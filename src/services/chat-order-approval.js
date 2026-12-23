import { createHmac, timingSafeEqual } from 'node:crypto';
import ChatOrderApproval from '../models/chat-order-approval.js';

function executeLean(query) {
  return query && typeof query.lean === 'function' ? query.lean() : query;
}

function clearPreviewFields() {
  return {
    confirmationId: null,
    previewRequestId: null,
    previewTotal: null,
    previewExpiresAt: null,
    approvalConsumedAt: null,
    authorizationId: null,
    usedApprovalIds: []
  };
}

export function createChatOrderApprovalStore({
  ApprovalModel = ChatOrderApproval,
  clock = () => new Date()
} = {}) {
  async function getState(userId, conversationId) {
    return executeLean(
      ApprovalModel.findOne({ userId, conversationId })
    );
  }

  async function setLastUserMessageId(userId, conversationId, messageId) {
    await executeLean(
      ApprovalModel.findOneAndUpdate(
        { userId, conversationId },
        {
          $set: { lastUserMessageId: messageId },
          $setOnInsert: { userId, conversationId }
        },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
      )
    );
  }

  async function recordPreview({
    userId,
    conversationId,
    requestId,
    messageId,
    confirmationId,
    total,
    expiresAt
  }) {
    const previewExpiry = new Date(expiresAt);
    if (
      typeof confirmationId !== 'string' ||
      confirmationId.trim() === '' ||
      !Number.isFinite(total) ||
      Number.isNaN(previewExpiry.getTime())
    ) {
      throw new Error('Order preview data is invalid');
    }

    await executeLean(
      ApprovalModel.findOneAndUpdate(
        { userId, conversationId },
        {
          $set: {
            ...clearPreviewFields(),
            lastUserMessageId: messageId,
            confirmationId,
            previewRequestId: requestId,
            previewTotal: total,
            previewExpiresAt: previewExpiry
          },
          $setOnInsert: { userId, conversationId }
        },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
      )
    );
  }

  async function invalidateUserPreviews(userId) {
    await ApprovalModel.updateMany(
      { userId, confirmationId: { $ne: null } },
      { $set: clearPreviewFields() }
    );
  }

  async function consumeChatAuthorization(claims) {
    const filter = {
      userId: claims.userId,
      conversationId: claims.conversationId,
      confirmationId: claims.confirmationId,
      previewRequestId: { $ne: claims.requestId },
      previewTotal: claims.previewTotal,
      previewExpiresAt: {
        $eq: new Date(claims.expiresAt),
        $gt: clock()
      },
      approvalConsumedAt: null,
      authorizationId: null
    };
    const update = {
      $set: {
        approvalConsumedAt: clock(),
        authorizationId: claims.authorizationId
      }
    };
    if (claims.approvalId) {
      filter.usedApprovalIds = { $ne: claims.approvalId };
      update.$addToSet = { usedApprovalIds: claims.approvalId };
    }

    return executeLean(
      ApprovalModel.findOneAndUpdate(filter, update, {
        returnDocument: 'after'
      })
    );
  }

  return {
    getState,
    setLastUserMessageId,
    recordPreview,
    invalidateUserPreviews,
    consumeChatAuthorization
  };
}

export const chatOrderApprovalStore = createChatOrderApprovalStore();

export function signOrderAuthorization(claims, secret) {
  if (typeof secret !== 'string' || secret.length === 0) {
    throw new Error('Order approval secret is required');
  }
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const signature = createHmac('sha256', secret)
    .update(payload)
    .digest('base64url');
  return `${payload}.${signature}`;
}

export function verifyOrderAuthorization(token, secret, now = new Date()) {
  if (
    typeof token !== 'string' ||
    typeof secret !== 'string' ||
    secret.length === 0
  ) {
    return null;
  }

  const [payload, signature, ...rest] = token.split('.');
  if (!payload || !signature || rest.length > 0) return null;

  const expected = createHmac('sha256', secret)
    .update(payload)
    .digest();
  let actual;
  try {
    actual = Buffer.from(signature, 'base64url');
  } catch {
    return null;
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return null;
  }

  let claims;
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const expiresAt = new Date(claims?.expiresAt);
  if (
    !claims ||
    typeof claims !== 'object' ||
    typeof claims.userId !== 'string' ||
    typeof claims.conversationId !== 'string' ||
    typeof claims.requestId !== 'string' ||
    typeof claims.confirmationId !== 'string' ||
    typeof claims.authorizationId !== 'string' ||
    !Number.isFinite(claims.previewTotal) ||
    !['message', 'button'].includes(claims.approvalKind) ||
    (claims.approvalKind === 'button' &&
      (typeof claims.approvalId !== 'string' ||
        claims.approvalId.trim() === '' ||
        typeof claims.toolCallId !== 'string' ||
        claims.toolCallId.trim() === '')) ||
    (claims.approvalKind === 'message' && claims.approvalId !== undefined) ||
    Number.isNaN(expiresAt.getTime()) ||
    expiresAt <= now
  ) {
    return null;
  }
  return claims;
}
