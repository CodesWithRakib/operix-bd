import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

export interface AuthState {
  pendingMfaToken: string | null;
  pendingMfaEmail: string | null;
  lastRefreshFailedAt: number | null;
  sessionCleared: boolean;
}

const initialState: AuthState = {
  pendingMfaToken: null,
  pendingMfaEmail: null,
  lastRefreshFailedAt: null,
  sessionCleared: false,
};

export const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    setMfaChallenge(state, action: PayloadAction<{ mfaToken: string; email: string }>) {
      state.pendingMfaToken = action.payload.mfaToken;
      state.pendingMfaEmail = action.payload.email;
      state.sessionCleared = false;
    },
    clearMfaChallenge(state) {
      state.pendingMfaToken = null;
      state.pendingMfaEmail = null;
    },
    clearSessionCleared(state) {
      state.sessionCleared = false;
    },
    markSessionCleared(state) {
      state.pendingMfaToken = null;
      state.pendingMfaEmail = null;
      state.lastRefreshFailedAt = Date.now();
      state.sessionCleared = true;
    },
  },
});

export const { setMfaChallenge, clearMfaChallenge, clearSessionCleared, markSessionCleared } =
  authSlice.actions;
export const authReducer = authSlice.reducer;
