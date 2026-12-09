import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { PutioClient } from "../api/putio";
import { library } from "../lib/library";
import { clearSourcesFile, startSourcesFileLoader } from "../lib/sourcesFile";
import { keys, readString, writeString } from "../lib/storage";

interface Session {
  putio?: PutioClient;
  /** For requests that carry it themselves (the source proxy's x-putio-token). */
  putioToken?: string;
  setPutioToken: (token: string | null) => void;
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
  const signOut = useCallback(() => {
    setPutioToken(null);
    // Another account must never see this one's library.
    library.clear();
    clearSourcesFile();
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
