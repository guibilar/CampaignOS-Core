import { User } from "./User";

export interface UserPage {
  users: User[];
  hasMore: boolean;
}
