import { create } from 'zustand';

interface UpdatePromptState {
  /** Version waiting to be installed (null = up to date). */
  version: string | null;
  /** "Più tardi": hides the card until reopened or the app restarts. */
  dismissed: boolean;
  setVersion: (version: string | null) => void;
  dismiss: () => void;
  reopen: () => void;
}

/** Shared by the update card and the version label that brings it back. */
export const useUpdatePrompt = create<UpdatePromptState>()((set) => ({
  version: null,
  dismissed: false,
  setVersion: (version) => set({ version }),
  dismiss: () => set({ dismissed: true }),
  reopen: () => set({ dismissed: false }),
}));
