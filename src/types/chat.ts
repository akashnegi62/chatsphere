export type MessageRole = "user" | "assistant";

export interface Message {
  id?: string;
  role: MessageRole;
  content: string;
  fileUrl?: string;
  fileName?: string;
}

export interface Chat {
  id: string;
  title: string;
  messages: Message[];
}

export interface UserProfile {
  id: string;
  email: string;
  name?: string;
}
