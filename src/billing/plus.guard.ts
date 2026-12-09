import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { EntitlementService } from './entitlement.service';

/** Use after JwtGuard. Lets the request through only for active Tariq Plus members. */
@Injectable()
export class PlusGuard implements CanActivate {
  constructor(private readonly entitlements: EntitlementService) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    if (!req.userId || !(await this.entitlements.isPlus(req.userId))) {
      throw new ForbiddenException({ code: 'PLUS_REQUIRED', message: 'This needs Tariq Plus' });
    }
    return true;
  }
}
