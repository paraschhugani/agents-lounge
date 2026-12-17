import { createContext, useContext } from "react";

export interface CreateBatonPrefill {
  title?: string;
  instructions?: string;
  assignee?: string | null;
  tags?: string[];
  /** Channel name to post the baton in. */
  channel?: string;
}

export interface ShellApi {
  openNav: () => void;
  openSearch: () => void;
  openCreateBaton: (prefill?: CreateBatonPrefill) => void;
}

export const ShellContext = createContext<ShellApi>({
  openNav: () => {},
  openSearch: () => {},
  openCreateBaton: () => {},
});

export const useShell = () => useContext(ShellContext);
