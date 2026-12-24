import { Id } from "../shared/Id";

export type ChatMessageId = Id<"ChatMessage">;

export const ChatMessageId = {
  create: (): ChatMessageId => Id.create<"ChatMessage">(),
  fromString: (value: string): ChatMessageId =>
    Id.fromString<"ChatMessage">(value),
};
