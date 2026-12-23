import { Global, Inject, Module, type OnModuleInit } from '@nestjs/common'
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core'
import { DataSource } from 'typeorm'
import { initializeRoles } from './access'
import { AdminAuthController } from './auth'
import { AdminAuthGuard, AdminAuditInterceptor, PermissionGuard } from './guard'

export {
  Authenticated,
  RequirePermission,
  invalidateRolePermissionsCache,
  requireAccess,
  scopedActor,
  type Admin,
  type AdminRequest,
} from './access'
export { invalidateAllowlistCache, throttleLocal } from './guard'
export { audit } from './audit'
export { requestApproval, decideApproval, type Approval } from './approval'
export { totp } from './crypto'
export {
  decryptSmtpPassword,
  encryptSmtpPassword,
  hasActiveMailTransport,
  hasMailTransport,
  readSmtpConfig,
  readStoredSmtpRow,
  resolveRuntimeSmtpConfig,
  sendAdminPasswordResetMail,
  sendAdminPasswordResetMailWithDb,
  sendSmtpMail,
  verifySmtpConnection,
  type SmtpConfig,
  type SmtpEncryption,
  type StoredSmtpRow,
} from './mailer'
export { provisionAdmin } from './provision'

@Global()
@Module({
  controllers: [AdminAuthController],
  providers: [
    { provide: APP_GUARD, useClass: AdminAuthGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
    { provide: APP_INTERCEPTOR, useClass: AdminAuditInterceptor },
  ],
})
export class SecurityModule implements OnModuleInit {
  constructor(@Inject(DataSource) private db: DataSource) {}
  async onModuleInit() {
    await this.db.transaction(initializeRoles)
    const { invalidateRolePermissionsCache } = await import('./access')
    invalidateRolePermissionsCache(this.db)
  }
}
