export type MandiUser = {
  id: number;
  username: string;
  email: string;
  display_name: string;
  position: string;
};

export type AuthSession = {
  token: string;
  user: MandiUser;
  permissions: string[];
};

export type AuthContextValue = {
  session: AuthSession | null;
  isLoading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
};
