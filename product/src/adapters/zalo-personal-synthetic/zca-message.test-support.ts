import { resolve } from 'node:path';

// Load only the original donor message model and its enum, never the package entry point.
const models = require(resolve(__dirname, '../../../test-vendors/zca-js-2.4.0/Message.cjs')) as {
  UserMessage: new (accountId: string, data: Record<string, unknown>) => unknown;
  GroupMessage: new (accountId: string, data: Record<string, unknown>) => unknown;
};

export const zcaUserMessage = (accountId: string, data: Record<string, unknown>) => new models.UserMessage(accountId, data);
export const zcaGroupMessage = (accountId: string, data: Record<string, unknown>) => new models.GroupMessage(accountId, data);
