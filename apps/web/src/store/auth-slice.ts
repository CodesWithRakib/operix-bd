import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

export interface AuthState {
  pendingMfaToken: string | null;
  pendingMfaEmail: string | null;
  lastRefreshFailedAt: number | null;
}

const initialState: AuthState = {
  pendingMfaToken: null,
  pendingMfaEmail: null,
  lastRefreshFailedAt: null,
};

export const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    setMfaChallenge(state, action: PayloadAction<{ mfaToken: string; email: string }>) {
      state.pendingMfaToken = action.payload.mfaToken;
      state.pendingMfaEmail = action.payload.email;
    },
    clearMfaChallenge(state) {
      state.pendingMfaToken = null;
      state.pendingMfaEmail = null;
    },
    markSessionCleared(state) {
      state.pendingMfaToken = null;
      state.pendingMfaEmail = null;
      state.lastRefreshFailedAt = Date.now();
    },
  },
});

export const { setMfaChallenge, clearMfaChallenge, markSessionCleared } = authSlice.actions;
export const authReducer = authSlice.reducer;
