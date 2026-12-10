import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PutioClient } from "../api/putio";
import { forgetAccount, leaveAccount } from "../lib/signOut";
import { startSourcesFileLoader } from "../lib/sourcesFile";
import { keys, readString, writeString } from "../lib/storage";

interface Session {
  putio?: PutioClient;
  /** For requests that carry it themselves (the source proxy's x-putio-token). */
  putioToken?: string;
  setPutioToken: (token: string | null) => void;
  /** The profile in use is saved first (at most 5 s), then the token and this account's data go. Not from inside a
   * Kids profile without the PIN, unless `revoked` (put.io no longer accepts the sign-in). */
  signOut: (options?: { revoked?: boolean }) => void;
}

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [putioToken, setPutio] = useState(() => readString(keys.putioToken));

  // Older versions kept a second account's token here; nothing uses it any more.
  useEffect(() => { writeString(keys.oldChillToken, null); }, []);

  const setPutioToken = useCallback((token: string | null) => {
    writeString(keys.putioToken, token);
    // Signed in again: put.io's earlier sign-out is no longer news.
    if (token) writeString(keys.putioRevoked, null);
    setPutio(token);
  }, []);
  const signingOut = useRef(false);
  const signOut = useCallback((options?: { revoked?: boolean }) => {
    if (signingOut.current) return;
    signingOut.current = true;
    void (async () => {
      let left = true;
      try {
        // The profile's last changes go to put.io (with the token still here), then its copies are forgotten. A Kids
        // profile without the PIN stays signed in.
        left = await leaveAccount({ force: options?.revoked === true });
      } finally {
        if (left) {
          // Before the token goes, so the app says why at once (App.tsx).
          if (options?.revoked) writeString(keys.putioRevoked, "1");
          setPutioToken(null);
          // Another account must never see this one's person, library, sources or sent downloads.
          forgetAccount();
        }
        signingOut.current = false;
      }
    })();
  }, [setPutioToken]);

  // Reads the user's search-sources.json while a put.io token exists.
  useEffect(() => {
    if (!putioToken) return;
    return startSourcesFileLoader(() => putioToken);
  }, [putioToken]);

  const value = useMemo<Session>(() => ({
    putio: putioToken ? new PutioClient(putioToken) : undefined,
    putioToken: putioToken ?? undefined,
    setPutioToken, signOut,
  }), [putioToken, setPutioToken, signOut]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession outside SessionProvider");
  return session;
}

/** For put.io-only screens (Files, Trash, Library's downloads), shown only when signed in. */
export function usePutio(): PutioClient {
  const { putio } = useSession();
  if (!putio) throw new Error("Not signed in to put.io");
  return putio;
}
