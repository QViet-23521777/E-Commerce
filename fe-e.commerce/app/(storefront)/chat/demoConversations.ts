// i18n-ignore demo data
// Demo conversations for the buyer chat page. The page shows them as received:
// shop names, message bodies and times are sample data, not interface text, so
// they stay as written and this file is not part of the message-catalog scan.
// Real chat lives in components/ChatWidget.tsx.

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

export const INITIAL_CONVERSATIONS: Conversation[] = [
  {
    id: 1,
    shop: "Nordic Living Co.",
    avatar: "NL",
    lastMessage: "Your order has been shipped!",
    time: "10:32 AM",
    unread: 2,
    online: true,
    messages: [
      {
        id: 1,
        from: "buyer",
        text: "Hi, I wanted to check on the status of order #4918.",
        time: "10:20 AM",
      },
      {
        id: 2,
        from: "shop",
        text: "Hello Alex! Your V60 Ceramic Dripper has been dispatched and is on its way.",
        time: "10:28 AM",
      },
      {
        id: 3,
        from: "shop",
        text: "Your order has been shipped! Tracking number: NOR-4918-QW7XY via Bring Logistics.",
        time: "10:32 AM",
      },
    ],
  },
  {
    id: 2,
    shop: "Craft & Grain Studio",
    avatar: "CG",
    lastMessage: "We can do a custom engraving for you",
    time: "Yesterday",
    unread: 0,
    online: false,
    messages: [
      {
        id: 1,
        from: "buyer",
        text: "Do you offer custom engraving on the Bamboo Lamp?",
        time: "Yesterday",
      },
      {
        id: 2,
        from: "shop",
        text: "We can do a custom engraving for you! Just send us the text you'd like. It's $15 extra.",
        time: "Yesterday",
      },
    ],
  },
  {
    id: 3,
    shop: "Wool & Weave",
    avatar: "WW",
    lastMessage: "The Frost Grey is back in stock!",
    time: "Mon",
    unread: 1,
    online: true,
    messages: [
      {
        id: 1,
        from: "buyer",
        text: "Can you notify me when the Frost Grey throw is back in stock?",
        time: "Mon",
      },
      {
        id: 2,
        from: "shop",
        text: "The Frost Grey is back in stock! Grab it before it sells out again.",
        time: "Mon",
      },
    ],
  },
  {
    id: 4,
    shop: "Minimal Works",
    avatar: "MW",
    lastMessage: "Sure, we can hold it for 48 hours.",
    time: "Sun",
    unread: 0,
    online: false,
    messages: [
      {
        id: 1,
        from: "buyer",
        text: "Is the Leather Journal still available? Can you hold one for me?",
        time: "Sun",
      },
      {
        id: 2,
        from: "shop",
        text: "Sure, we can hold it for 48 hours.",
        time: "Sun",
      },
    ],
  },
];
