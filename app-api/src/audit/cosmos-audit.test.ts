import CosmosAuditClient from './cosmos-audit';

// Mock @azure/cosmos so tests run without Azure credentials
const mockCreate = jest.fn().mockResolvedValue({ resource: {} });

jest.mock('@azure/cosmos', () => {
  return {
    CosmosClient: jest.fn().mockImplementation(() => ({
      database: jest.fn().mockReturnValue({
        container: jest.fn().mockReturnValue({
          items: { create: mockCreate },
        }),
      }),
    })),
  };
});

describe('CosmosAuditClient', () => {
  let client: CosmosAuditClient;

  beforeEach(() => {
    mockCreate.mockClear();
    client = new CosmosAuditClient(
      'https://fake.documents.azure.com',
      'fake-key',
      'audit-db',
      'audit-container',
    );
  });

  test('appendAudit returns completed entry with id and timestamp', async () => {
    const input = {
      eventType: 'TEST',
      actorId: 'u1',
      targetId: 't1',
      payload: {},
    };

    const result = await client.appendAudit(input);

    // id is a non-empty string
    expect(typeof result.id).toBe('string');
    expect(result.id.length).toBeGreaterThan(0);

    // timestamp is a valid ISO-8601 date
    expect(typeof result.timestamp).toBe('string');
    expect(new Date(result.timestamp).toISOString()).toBe(result.timestamp);

    // input fields are preserved
    expect(result.eventType).toBe(input.eventType);
    expect(result.actorId).toBe(input.actorId);
    expect(result.targetId).toBe(input.targetId);
    expect(result.payload).toEqual(input.payload);

    // items.create was called with the completed entry
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockCreate).toHaveBeenCalledWith(result);
  });

  test('no mutate methods exist on the client', () => {
    const c = client as unknown as Record<string, unknown>;
    expect(c['update']).toBeUndefined();
    expect(c['delete']).toBeUndefined();
    expect(c['replace']).toBeUndefined();
    expect(c['upsert']).toBeUndefined();
  });
});
