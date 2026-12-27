import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, setCsrf, subscribeUnauthorized, type Person, type User } from "./api";

interface AuthState {
  user: User | null;
  people: Person[];
  loading: boolean;
  login: (username: string, password: string, totp?: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const Ctx = createContext<AuthState>(null as any);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [loading, setLoading] = useState(true);

  const loadPeople = useCallback(async () => setPeople(await api<Person[]>("GET", "/people")), []);

  const refresh = useCallback(async () => {
    try {
      const me = await api<{ user: User; csrf: string }>("GET", "/auth/me");
      setCsrf(me.csrf);
      setUser(me.user);
      await loadPeople();
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, [loadPeople]);

  useEffect(() => {
    refresh();
    return subscribeUnauthorized(() => {
      setCsrf("");
      setUser(null);
    });
  }, [refresh]);

  const login = async (username: string, password: string, totp?: string) => {
    const r = await api<{ user: User; csrf: string }>("POST", "/auth/login", { username, password, totp: totp || undefined });
    setCsrf(r.csrf);
    setUser(r.user);
    await loadPeople();
  };
  const logout = async () => {
    try {
      await api("POST", "/auth/logout", {});
    } finally {
      setCsrf("");
      setUser(null);
    }
  };

  return <Ctx.Provider value={{ user, people, loading, login, logout, refresh }}>{children}</Ctx.Provider>;
}

export function usePerson() {
  const { people } = useAuth();
  return (id: number | null | undefined) => people.find((p) => p.id === id);
}
