'use client';

import { useRef, type ReactNode } from 'react';
import { Provider } from 'react-redux';
import { type AppStore, makeStore } from '../store';
import { PwaProvider } from './pwa-provider';

export function StoreProvider({ children }: { children: ReactNode }) {
  const storeRef = useRef<AppStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = makeStore();
  }
  return (
    <Provider store={storeRef.current}>
      <PwaProvider>{children}</PwaProvider>
    </Provider>
  );
}
