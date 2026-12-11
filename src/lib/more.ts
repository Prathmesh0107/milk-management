import { createContext, useContext } from 'react';
/** Lets any screen open the "More" sheet (profile / language / logout). */
export const MoreCtx = createContext<() => void>(() => {});
export const useOpenMore = () => useContext(MoreCtx);
