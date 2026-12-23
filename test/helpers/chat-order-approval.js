function keyFor(userId, conversationId) {
  return `${userId}:${conversationId}`;
}

function clearPreview(state) {
  return {
    ...state,
    confirmationId: null,
    previewRequestId: null,
    previewTotal: null,
    previewExpiresAt: null,
    approvalConsumedAt: null,
    authorizationId: null,
    usedApprovalIds: []
  };
}

export function createTestChatOrderApprovalStore() {
  const states = new Map();

  return {
    async getState(userId, conversationId) {
      return states.get(keyFor(userId, conversationId)) || null;
    },
    async setLastUserMessageId(userId, conversationId, messageId) {
      const key = keyFor(userId, conversationId);
      const state = states.get(key) || { userId, conversationId };
      state.lastUserMessageId = messageId;
      states.set(key, state);
    },
    async recordPreview(preview) {
      const key = keyFor(preview.userId, preview.conversationId);
      states.set(key, {
        userId: preview.userId,
        conversationId: preview.conversationId,
        lastUserMessageId: preview.messageId,
        confirmationId: preview.confirmationId,
        previewRequestId: preview.requestId,
        previewTotal: preview.total,
        previewExpiresAt: new Date(preview.expiresAt),
        approvalConsumedAt: null,
        authorizationId: null,
        usedApprovalIds: []
      });
    },
    async invalidateUserPreviews(userId) {
      for (const [key, state] of states) {
        if (state.userId === userId && state.confirmationId !== null) {
          states.set(key, clearPreview(state));
        }
      }
    },
    async consumeChatAuthorization(claims) {
      const state = await this.getState(claims.userId, claims.conversationId);
      if (
        !state ||
        state.confirmationId !== claims.confirmationId ||
        state.previewRequestId === claims.requestId ||
        state.previewTotal !== claims.previewTotal ||
        new Date(state.previewExpiresAt).getTime() !==
          new Date(claims.expiresAt).getTime() ||
        new Date(state.previewExpiresAt) <= new Date() ||
        state.approvalConsumedAt !== null ||
        state.authorizationId !== null ||
        (claims.approvalId &&
          state.usedApprovalIds.includes(claims.approvalId))
      ) {
        return null;
      }
      state.approvalConsumedAt = new Date();
      state.authorizationId = claims.authorizationId;
      if (claims.approvalId) state.usedApprovalIds.push(claims.approvalId);
      return state;
    },
  };
}
