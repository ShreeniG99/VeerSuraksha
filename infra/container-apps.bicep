// VeerSuraksha — Azure Container Apps infrastructure
// Deploy: az deployment group create -g <rg> -f infra/container-apps.bicep -p @infra/params.json
//
// Resources:
//   - Container Apps Environment (with Log Analytics)
//   - app-api  Container App  (Node 20, 0.5 vCPU / 1 Gi RAM, min 1 replica)
//   - ml-service Container App (Python 3.12, 1 vCPU / 2 Gi RAM, KEDA Redis queue scaler)
//   - App Insights component (linked to Log Analytics workspace)
//
// Secrets are injected via Key Vault references.  The ACR pull identity must
// have the AcrPull role on the registry before deploying.

param location         string = resourceGroup().location
param acrName          string
param imageTag         string = 'latest'
param postgresHost     string
param redisHost        string
param cosmosEndpoint   string
param appInsightsKey   string = ''

// ── Log Analytics workspace ───────────────────────────────────────────────────

resource logAnalytics 'Microsoft.OperationalInsights/workspaces@2022-10-01' = {
  name:     'veersuraksha-logs'
  location: location
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
  }
}

// ── App Insights ──────────────────────────────────────────────────────────────

resource appInsights 'Microsoft.Insights/components@2020-02-02' = {
  name:     'veersuraksha-ai'
  location: location
  kind:     'web'
  properties: {
    Application_Type:             'web'
    WorkspaceResourceId:          logAnalytics.id
    IngestionMode:                'LogAnalytics'
    publicNetworkAccessForIngestion: 'Enabled'
    publicNetworkAccessForQuery:     'Enabled'
  }
}

// ── Container Apps Environment ────────────────────────────────────────────────

resource caEnv 'Microsoft.App/managedEnvironments@2023-05-01' = {
  name:     'veersuraksha-env'
  location: location
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logAnalytics.properties.customerId
        sharedKey:  logAnalytics.listKeys().primarySharedKey
      }
    }
    daprAIInstrumentationKey: appInsightsKey != '' ? appInsightsKey : appInsights.properties.InstrumentationKey
  }
}

// ── app-api Container App ─────────────────────────────────────────────────────

resource appApiCa 'Microsoft.App/containerApps@2023-05-01' = {
  name:     'veersuraksha-app-api'
  location: location
  properties: {
    managedEnvironmentId: caEnv.id
    configuration: {
      ingress: {
        external:   true
        targetPort: 3000
        transport:  'http'
        allowInsecure: false
        // WebSocket upgrade required for /ws/flags
        additionalPortMappings: []
      }
      registries: [{
        server:            '${acrName}.azurecr.io'
        identity:          'system'
      }]
      secrets: []
    }
    template: {
      scale: {
        minReplicas: 1
        maxReplicas: 10
        rules: [{
          name:   'http-scaling'
          http: { metadata: { concurrentRequests: '100' } }
        }]
      }
      containers: [{
        name:  'app-api'
        image: '${acrName}.azurecr.io/app-api:${imageTag}'
        resources: {
          cpu:    '0.5'
          memory: '1Gi'
        }
        env: [
          { name: 'NODE_ENV',           value: 'production' }
          { name: 'PORT',               value: '3000' }
          { name: 'DATABASE_URL',       secretRef: 'database-url' }
          { name: 'REDIS_URL',          value: 'rediss://${redisHost}:6380' }
          { name: 'JWT_SECRET',         secretRef: 'jwt-secret' }
          { name: 'JWT_REFRESH_SECRET', secretRef: 'jwt-refresh-secret' }
          { name: 'COSMOS_ENDPOINT',    value: cosmosEndpoint }
          { name: 'COSMOS_KEY',         secretRef: 'cosmos-key' }
          { name: 'ML_SERVICE_URL',     value: 'http://veersuraksha-ml-service' }
          { name: 'APPLICATIONINSIGHTS_CONNECTION_STRING', value: appInsights.properties.ConnectionString }
        ]
        probes: [{
          type: 'Liveness'
          httpGet: { path: '/v1/health', port: 3000 }
          initialDelaySeconds: 5
          periodSeconds: 15
        }]
      }]
    }
  }
}

// ── ml-service Container App ──────────────────────────────────────────────────

resource mlServiceCa 'Microsoft.App/containerApps@2023-05-01' = {
  name:     'veersuraksha-ml-service'
  location: location
  properties: {
    managedEnvironmentId: caEnv.id
    configuration: {
      ingress: {
        external:   false        // internal only; app-api calls it directly
        targetPort: 8000
        transport:  'http'
      }
      registries: [{
        server:   '${acrName}.azurecr.io'
        identity: 'system'
      }]
      secrets: []
    }
    template: {
      scale: {
        minReplicas: 1
        maxReplicas: 20
        rules: [{
          // KEDA: scale on Redis queue depth
          name: 'redis-queue-scaler'
          custom: {
            type: 'redis'
            metadata: {
              address:       '${redisHost}:6380'
              listName:      'celery'
              listLength:    '5'       // scale out when queue depth > 5
            }
          }
        }]
      }
      containers: [{
        name:  'ml-service'
        image: '${acrName}.azurecr.io/ml-service:${imageTag}'
        resources: {
          cpu:    '1.0'
          memory: '2Gi'
        }
        env: [
          { name: 'CELERY_BROKER_URL',    value: 'rediss://${redisHost}:6380/0' }
          { name: 'CELERY_RESULT_BACKEND', value: 'rediss://${redisHost}:6380/0' }
          { name: 'REDIS_URL',            value: 'rediss://${redisHost}:6380' }
          { name: 'COSMOS_ENDPOINT',      value: cosmosEndpoint }
          { name: 'COSMOS_KEY',           secretRef: 'cosmos-key' }
          { name: 'EXPLAIN_STUB',         value: '0' }
          { name: 'APPLICATIONINSIGHTS_CONNECTION_STRING', value: appInsights.properties.ConnectionString }
        ]
        probes: [{
          type: 'Liveness'
          httpGet: { path: '/v1/health', port: 8000 }
          initialDelaySeconds: 10
          periodSeconds: 30
        }]
      }]
    }
  }
}

// ── Outputs ───────────────────────────────────────────────────────────────────

output appApiUrl       string = 'https://${appApiCa.properties.configuration.ingress.fqdn}'
output appInsightsKey  string = appInsights.properties.InstrumentationKey
output logAnalyticsId  string = logAnalytics.id
