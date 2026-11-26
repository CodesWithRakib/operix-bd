import type { AuthMeDto, ErrorEnvelope, LoginResponseDto } from '@operix/contracts';

export interface ParsedApiError {
  status: number;
  code: string;
  message: string;
  requestId: string | null;
  retryAfterSeconds: number | null;
  fieldErrors: Record<string, string[]>;
}

export function parseRtkError(error: unknown): ParsedApiError | null {
  if (!error || typeof error !== 'object') {
    return null;
  }
  const fetchErr = error as { status?: number | string; data?: Partial<ErrorEnvelope> };
  const status = typeof fetchErr.status === 'number' ? fetchErr.status : 500;
  const errObj = fetchErr.data?.error;

  return {
    status,
    code: errObj?.code ?? 'INTERNAL_ERROR',
    message: errObj?.message ?? 'Unable to complete request. Please try again.',
    requestId: errObj?.requestId ?? null,
    retryAfterSeconds:
      typeof errObj?.details?.retryAfterSeconds === 'number'
        ? errObj.details.retryAfterSeconds
        : null,
    fieldErrors: errObj?.details?.fieldErrors ?? {},
  };
}

export function sanitizeRedirectPath(candidate: string | null): string | null {
  if (!candidate) {
    return null;
  }
  if (!candidate.startsWith('/') || candidate.startsWith('//')) {
    return null;
  }
  return candidate;
}

export function resolvePostLoginRoute(input: {
  login?: LoginResponseDto;
  me?: AuthMeDto;
  redirectParam?: string | null;
}): string {
  const safeRedirect = sanitizeRedirectPath(input.redirectParam ?? null);

  if (input.login?.mfaEnrollmentRequired || input.me?.mfaEnrollmentRequired) {
    return '/app/settings/security?enrollMfa=1';
  }

  if (safeRedirect && !safeRedirect.startsWith('/login')) {
    return safeRedirect;
  }

  if (input.me) {
    const roleCodes = new Set(input.me.roles.map((r) => r.roleCode));
    if (roleCodes.has('PLATFORM_OWNER') || roleCodes.has('PLATFORM_ADMIN')) {
      return '/platform/overview';
    }
    if (!input.me.user.isPlatformStaff) {
      if (roleCodes.has('CLIENT_OWNER') || roleCodes.has('CLIENT_MANAGER')) {
        return '/portal/dashboard';
      }
      if (roleCodes.has('CLIENT_FINANCE_VIEWER')) {
        return '/portal/invoices';
      }
      if (roleCodes.has('CLIENT_STAFF')) {
        return '/portal/orders';
      }
      return '/portal/dashboard';
    }
    if (roleCodes.has('FINANCE_MANAGER')) {
      return '/app/finance/overview';
    }
    if (roleCodes.has('SUPPORT_AGENT')) {
      return '/app/support/tickets';
    }
    if (roleCodes.has('SALES_AGENT')) {
      return '/app/crm/pipeline';
    }
    if (roleCodes.has('QA_REVIEWER')) {
      return '/app/quality/reviews';
    }
    if (roleCodes.has('OPERATIONS_EXECUTIVE') && !roleCodes.has('OPERATIONS_MANAGER') && !roleCodes.has('TEAM_LEAD')) {
      return '/app/inbox/assigned';
    }
    return '/app/dashboard';
  }

  if (input.login?.user.isPlatformStaff) {
    return '/app/dashboard';
  }
  return '/portal/dashboard';
}
