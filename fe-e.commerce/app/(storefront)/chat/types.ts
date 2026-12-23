// Shapes of the buyer chat page. Real chat lives in components/ChatWidget.tsx.

export type Sender = "buyer" | "shop";

export type Message = {
  id: number;
  from: Sender;
  text: string;
  time: string;
};

export type Conversation = {
  id: number;
  shop: string;
  avatar: string;
  lastMessage: string;
  time: string;
  unread: number;
  online: boolean;
  messages: Message[];
};
