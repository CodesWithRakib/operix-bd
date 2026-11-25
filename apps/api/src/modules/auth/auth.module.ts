import { Module } from '@nestjs/common';
import { AccessControlModule } from '../access-control/access-control.module.js';
import { AuthController } from './auth.controller.js';
import { AuthRateLimitService } from './auth-rate-limit.service.js';
import { AuthService } from './auth.service.js';
import { MfaService } from './mfa.service.js';
import { PasswordService } from './password.service.js';

@Module({
  imports: [AccessControlModule],
  controllers: [AuthController],
  providers: [AuthService, PasswordService, MfaService, AuthRateLimitService],
  exports: [AuthService, PasswordService, MfaService],
})
export class AuthModule {}
