import { Global, Module } from '@nestjs/common';
import { BillingController } from './billing.controller';
import { EntitlementService } from './entitlement.service';
import { PlusGuard } from './plus.guard';

@Global()
@Module({ controllers: [BillingController], providers: [EntitlementService, PlusGuard], exports: [EntitlementService, PlusGuard] })
export class BillingModule {}
