// mail.controller.ts
import {
  Controller,
  Post,
  Body,
  Logger,
  Get,
  HttpException,
} from "@nestjs/common";
import { MailService } from "./mail.service";
import {
  VerifyEmailInterface,
  ResetPasswordEmailInterface,
  LoginInterface,
  SellerAcccountVerificationInterface,
} from "./interfaces/mail.interface";
import { MailHealthService } from "./mail.health";

@Controller()
export class MailController {
  private readonly logger = new Logger(MailController.name);

  constructor(
    private readonly mailService: MailService,
    private readonly mailHealthService: MailHealthService,
  ) {}

  // userServices sends every email through these HTTP routes (utils/mailClient.ts),
  // despite the test/ prefix. Keep mail-service off the public network.

  // ─── VERIFY EMAIL ─────────────────────────────────────────
  @Post("test/verify-email")
  async testVerifyEmail(@Body() data: VerifyEmailInterface) {
    this.logger.log(`[TEST] verify email: ${data.email}`);
    return this.mailService.sendVerificationEmail(data);
  }

  // ─── RESET PASSWORD ───────────────────────────────────────
  @Post("test/reset-password")
  async testResetPassword(@Body() data: ResetPasswordEmailInterface) {
    this.logger.log(`[TEST] reset password: ${data.email}`);
    return this.mailService.sendResetPasswordEmail(data);
  }

  // ─── LOGIN NOTIFICATION ───────────────────────────────────
  @Post("test/login-notification")
  async testLoginNotification(@Body() data: LoginInterface) {
    this.logger.log(`[TEST] login notification: ${data.email}`);
    return this.mailService.sendLoginNotificationEmail(data);
  }

  @Post("test/seller-account-verification")
  async testSellerAccountVerification(
    @Body() data: SellerAcccountVerificationInterface,
  ) {
    this.logger.log(`[TEST] seller account verification: ${data.email}`);
    return this.mailService.sendSellerAccountVerificationEmail(data);
  }

  @Post("test/send-admin-mail")
  async testSendAdminMail(@Body() data: any) {
    this.logger.log(`[TEST] send admin mail: ${data.email}`);
    return this.mailService.sendAdminAccountEmail(data);
  }

  // ─── HEALTH ───────────────────────────────────────────────
  @Get("health")
  async checkHealth() {
    const result = await this.mailHealthService.check();
    if (result.status !== "ok") {
      throw new HttpException(result, 503);
    }
    return result;
  }
}
