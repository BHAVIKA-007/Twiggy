import mongoose from 'mongoose';

const chatOrderApprovalSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    conversationId: { type: String, required: true },
    lastUserMessageId: { type: String, default: null },
    confirmationId: { type: String, default: null },
    previewRequestId: { type: String, default: null },
    previewTotal: { type: Number, default: null },
    previewExpiresAt: { type: Date, default: null },
    approvalConsumedAt: { type: Date, default: null },
    authorizationId: { type: String, default: null },
    usedApprovalIds: { type: [String], default: [] }
  },
  { collection: 'chat_order_approvals', timestamps: false, versionKey: false }
);

chatOrderApprovalSchema.index(
  { userId: 1, conversationId: 1 },
  { unique: true }
);

const ChatOrderApproval =
  mongoose.models.ChatOrderApproval ||
  mongoose.model('ChatOrderApproval', chatOrderApprovalSchema);

export default ChatOrderApproval;
