import { PutCommand, GetCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { resourceName } from '@playfusion/platform-lib';
import type { WindowRepository } from '../ports/window-repository.js';
import type { RegistrationWindow } from '../domain/registration-window.js';

export class DynamoDbWindowRepository implements WindowRepository {
  constructor(private readonly db: DynamoDBDocumentClient, private readonly table = resourceName('o5-windows')) {}
  async get(sportEventId: string) {
    const res = await this.db.send(new GetCommand({ TableName: this.table, Key: { sportEventId } }));
    return res.Item as RegistrationWindow | undefined;
  }
  async save(w: RegistrationWindow) {
    await this.db.send(new PutCommand({ TableName: this.table, Item: w }));
  }
  async createIfAbsent(w: RegistrationWindow) {
    try {
      await this.db.send(new PutCommand({ TableName: this.table, Item: w, ConditionExpression: 'attribute_not_exists(sportEventId)' }));
      return true;
    } catch (e) {
      if ((e as { name?: string }).name === 'ConditionalCheckFailedException') return false;
      throw e;
    }
  }
}
