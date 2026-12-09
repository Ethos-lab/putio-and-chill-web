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
  /** The profile in use is saved first (at most 5 s), then the token and this account's data go. */
  signOut: () => void;
}

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [putioToken, setPutio] = useState(() => readString(keys.putioToken));

  // Older versions kept a second account's token here; nothing uses it any more.
  useEffect(() => { writeString(keys.oldChillToken, null); }, []);

  const setPutioToken = useCallback((token: string | null) => {
    writeString(keys.putioToken, token);
    setPutio(token);
  }, []);
  const signingOut = useRef(false);
  const signOut = useCallback(() => {
    if (signingOut.current) return;
    signingOut.current = true;
    void (async () => {
      try {
        // The profile's last changes go to put.io (with the token still here), then its copies are forgotten.
        await leaveAccount();
      } finally {
        setPutioToken(null);
        // Another account must never see this one's person, library, sources or sent downloads.
        forgetAccount();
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

/** For screens shown only when signed in. */
export function usePutio(): PutioClient {
  const { putio } = useSession();
  if (!putio) throw new Error("Not signed in to put.io");
  return putio;
}
