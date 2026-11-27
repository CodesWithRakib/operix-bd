import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  COOKIE_ACCESS_TOKEN,
  COOKIE_CSRF_TOKEN,
  COOKIE_REFRESH_TOKEN,
  REFRESH_TOKEN_TTL_DAYS,
} from '@operix/config';
import {
  AcceptInvitationSchema,
  type AcceptInvitationDto,
  type AuthMeDto,
  ForgotPasswordSchema,
  type ForgotPasswordDto,
  LoginSchema,
  type LoginDto,
  type LoginResponseDto,
  MfaEnableSchema,
  type MfaEnableDto,
  type MfaSetupResponseDto,
  MfaVerifySchema,
  type MfaVerifyDto,
  ResetPasswordSchema,
  type ResetPasswordDto,
  type SessionDto,
  type InvitationPreviewDto,
} from '@operix/contracts';
import type { Request, Response } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import { ApiEnvService } from '../../core/config/core-config.module.js';
import type { AuthenticatedPrincipal } from '../access-control/access-control.types.js';
import {
  AllowInvalidTenantFallback,
  AllowUnverifiedMfa,
  CurrentUser,
  Public,
} from '../access-control/auth.decorators.js';
import { type AuthCookieBundle, AuthService } from './auth.service.js';

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly authService: AuthService,
    @Inject(ApiEnvService) private readonly envService: ApiEnvService,
  ) {}

  @Post('login')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Sign in with email & password (API-001)' })
  async login(
    @Body(new ZodValidationPipe(LoginSchema)) body: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LoginResponseDto> {
    const result = await this.authService.login({
      email: body.email,
      password: body.password,
      ipAddress: this.extractIp(req),
      userAgent: req.header('user-agent') ?? null,
    });

    if (result.cookies) {
      this.applyAuthCookies(res, result.cookies);
    }

    return result.payload;
  }

  @Post('mfa/verify')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Complete MFA challenge with TOTP or backup code (API-002)' })
  async verifyMfa(
    @Body(new ZodValidationPipe(MfaVerifySchema)) body: MfaVerifyDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.verifyMfaChallenge({
      mfaToken: body.mfaToken,
      code: body.code,
      ipAddress: this.extractIp(req),
      userAgent: req.header('user-agent') ?? null,
    });

    this.applyAuthCookies(res, result.cookies);
    return result.payload;
  }

  @Post('refresh')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotate single-use refresh token with family reuse detection (API-003)' })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const rawRefreshToken = (req.cookies as Record<string, string | undefined> | undefined)?.[
      COOKIE_REFRESH_TOKEN
    ];

    try {
      const { cookies } = await this.authService.refreshTokens({
        rawRefreshToken,
        ipAddress: this.extractIp(req),
        userAgent: req.header('user-agent') ?? null,
      });
      this.applyAuthCookies(res, cookies);
      return { refreshed: true };
    } catch (err) {
      this.clearAuthCookies(res);
      throw err;
    }
  }

  @Post('logout')
  @AllowUnverifiedMfa()
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke current session and clear auth cookies (API-004)' })
  async logout(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.authService.logout(principal, this.extractIp(req));
    this.clearAuthCookies(res);
    return { loggedOut: true };
  }

  @Post('password/forgot')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request password reset link safely without enumeration (API-005)' })
  async forgotPassword(
    @Body(new ZodValidationPipe(ForgotPasswordSchema)) body: ForgotPasswordDto,
    @Req() req: Request,
  ) {
    return this.authService.forgotPassword(body.email, this.extractIp(req));
  }

  @Post('password/reset')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reset password via single-use token and revoke all sessions (API-006)' })
  async resetPassword(
    @Body(new ZodValidationPipe(ResetPasswordSchema)) body: ResetPasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const out = await this.authService.resetPassword({
      token: body.token,
      newPassword: body.newPassword,
      ipAddress: this.extractIp(req),
    });
    this.clearAuthCookies(res);
    return out;
  }

  @Get('invitations/validate')
  @Public()
  @ApiOperation({ summary: 'Preview invitation validity & role before account setup' })
  async validateInvitation(@Query('token') token = ''): Promise<InvitationPreviewDto> {
    return this.authService.validateInvitation(token);
  }

  @Post('invitations/accept')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Accept staff or client invitation & set initial password (API-007)' })
  async acceptInvitation(
    @Body(new ZodValidationPipe(AcceptInvitationSchema)) body: AcceptInvitationDto,
    @Req() req: Request,
  ) {
    return this.authService.acceptInvitation(body, this.extractIp(req));
  }

  @Get('me')
  @AllowUnverifiedMfa()
  @AllowInvalidTenantFallback()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Return current user, roles, accessible tenants & permissions (API-008)' })
  async me(@CurrentUser() principal: AuthenticatedPrincipal): Promise<AuthMeDto> {
    return this.authService.getMe(principal);
  }

  @Post('mfa/setup')
  @AllowUnverifiedMfa()
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Generate TOTP QR secret & recovery backup codes (API-009)' })
  async setupMfa(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Req() req: Request,
  ): Promise<MfaSetupResponseDto> {
    return this.authService.setupMfa(principal, this.extractIp(req));
  }

  @Post('mfa/enable')
  @AllowUnverifiedMfa()
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Verify initial 6-digit TOTP code and enable MFA (API-010)' })
  async enableMfa(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(MfaEnableSchema)) body: MfaEnableDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const out = await this.authService.enableMfa(principal, body.code, this.extractIp(req));
    this.applyAuthCookies(res, out.cookies);
    return { mfaEnabled: out.mfaEnabled };
  }

  @Get('sessions')
  @AllowUnverifiedMfa()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List active sessions for current user (API-011)' })
  async listSessions(@CurrentUser() principal: AuthenticatedPrincipal): Promise<SessionDto[]> {
    return this.authService.listSessions(principal);
  }

  @Delete('sessions/:sessionId')
  @AllowUnverifiedMfa()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke target active session (API-012)' })
  async revokeSession(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('sessionId') sessionId: string,
    @Req() req: Request,
  ) {
    return this.authService.revokeSession(principal, sessionId, this.extractIp(req));
  }

  @Post('ws-ticket')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Issue 30-second single-use WebSocket handshake ticket (API-013)' })
  async issueWsTicket(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.authService.issueWsTicket(principal);
  }

  private applyAuthCookies(res: Response, cookies: AuthCookieBundle): void {
    const secure = this.envService.env.NODE_ENV === 'production' || this.envService.env.NODE_ENV === 'staging';

    res.cookie(COOKIE_ACCESS_TOKEN, cookies.accessToken, {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: '/',
      maxAge: ACCESS_TOKEN_TTL_SECONDS * 1000,
    });

    if (cookies.refreshToken) {
      res.cookie(COOKIE_REFRESH_TOKEN, cookies.refreshToken, {
        httpOnly: true,
        secure,
        sameSite: 'strict',
        path: '/api/v1/auth/refresh',
        maxAge: REFRESH_TOKEN_TTL_DAYS * 86400 * 1000,
      });
    }

    res.cookie(COOKIE_CSRF_TOKEN, cookies.csrfToken, {
      httpOnly: false,
      secure,
      sameSite: 'lax',
      path: '/',
      maxAge: REFRESH_TOKEN_TTL_DAYS * 86400 * 1000,
    });
  }

  private clearAuthCookies(res: Response): void {
    res.clearCookie(COOKIE_ACCESS_TOKEN, { path: '/' });
    res.clearCookie(COOKIE_REFRESH_TOKEN, { path: '/api/v1/auth/refresh' });
    res.clearCookie(COOKIE_CSRF_TOKEN, { path: '/' });
  }

  private extractIp(req: Request): string | null {
    return req.ip || null;
  }
}
