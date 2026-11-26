export interface TelephonyProviderConfig {
  enabled: boolean;
  recordingEnabled: boolean;
}

export interface TelephonyProvider {
  readonly providerCode: string;
  isRecordingEnabled(): boolean;
  initiateCall(input: {
    toPhone: string;
    orderNumber: string;
    tenantId: string;
  }): Promise<{ accepted: boolean; callSid: string | null; reason: string }>;
}

export const DEFAULT_TELEPHONY_CONFIG: Readonly<TelephonyProviderConfig> = Object.freeze({
  enabled: false,
  recordingEnabled: false,
});

export class DisabledTelephonyProvider implements TelephonyProvider {
  readonly providerCode = 'MANUAL_LOG_ONLY';
  readonly config: Readonly<TelephonyProviderConfig>;

  constructor(config: Partial<TelephonyProviderConfig> = {}) {
    this.config = Object.freeze({
      enabled: config.enabled ?? DEFAULT_TELEPHONY_CONFIG.enabled,
      // REQ-030: Call recording remains strictly disabled by default.
      recordingEnabled: config.recordingEnabled ?? false,
    });
  }

  isRecordingEnabled(): boolean {
    return this.config.recordingEnabled;
  }

  async initiateCall(): Promise<{ accepted: boolean; callSid: string | null; reason: string }> {
    return {
      accepted: false,
      callSid: null,
      reason: 'Automated cloud telephony is disabled in v1; agents log manual COD call outcomes.',
    };
  }
}
