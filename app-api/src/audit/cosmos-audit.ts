import { CosmosClient, Container } from '@azure/cosmos';
import { createId } from '@paralleldrive/cuid2';

export interface AuditEntry {
  id: string;
  eventType: string;
  actorId: string;
  targetId: string;
  payload: Record<string, unknown>;
  timestamp: string;
}

export default class CosmosAuditClient {
  private readonly container: Container;

  constructor(
    endpoint: string,
    key: string,
    databaseId: string,
    containerId: string,
  ) {
    const client = new CosmosClient({ endpoint, key });
    this.container = client.database(databaseId).container(containerId);
  }

  async appendAudit(
    entry: Omit<AuditEntry, 'id' | 'timestamp'>,
  ): Promise<AuditEntry> {
    const completed: AuditEntry = {
      ...entry,
      id: createId(),
      timestamp: new Date().toISOString(),
    };
    await this.container.items.create(completed);
    return completed;
  }
}
