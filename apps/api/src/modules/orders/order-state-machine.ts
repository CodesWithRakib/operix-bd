import {
  getAllowedOrderTransitions,
  isValidOrderTransition,
  type OrderStatus,
} from '@operix/contracts';
import { DomainException } from '../../common/errors/domain.exception.js';

export function assertValidOrderTransition(fromStatus: OrderStatus, toStatus: OrderStatus): void {
  if (!isValidOrderTransition(fromStatus, toStatus)) {
    throw new DomainException(
      'INVALID_STATE_TRANSITION',
      `Cannot transition order from ${fromStatus} to ${toStatus}.`,
    );
  }
}

export function listAllowedOrderTransitions(fromStatus: OrderStatus): readonly OrderStatus[] {
  return getAllowedOrderTransitions(fromStatus);
}
