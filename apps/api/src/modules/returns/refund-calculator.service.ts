import { Injectable } from '@nestjs/common';
import {
  computeEligibleRefundMinor,
  type OrderStatus,
  type PaymentMethod,
} from '@operix/contracts';
import { and, eq } from 'drizzle-orm';
import { DomainException } from '../../common/errors/domain.exception.js';
import {
  courierSettlements,
  orderItems,
  orders,
  orderStatusHistory,
  returnItems,
  returnRequests,
  shipments,
} from '../../core/database/schema/index.js';
import type { OperixTx } from '../../core/database/tenant-db.service.js';

@Injectable()
export class RefundCalculatorService {
  async calculateEligibleInTx(
    tx: OperixTx,
    input: {
      tenantId: string;
      returnRequestId: string;
      includeDeliveryFee?: boolean;
    },
  ): Promise<{
    eligibleAmountMinor: number;
    codCollectedOrDelivered: boolean;
    orderId: string;
    orderStatus: OrderStatus;
    paymentMethod: PaymentMethod;
  }> {
    const [retRow] = await tx
      .select({
        returnReq: returnRequests,
        orderRow: orders,
      })
      .from(returnRequests)
      .innerJoin(orders, eq(orders.id, returnRequests.orderId))
      .where(
        and(
          eq(returnRequests.tenantId, input.tenantId),
          eq(returnRequests.id, input.returnRequestId),
        ),
      )
      .limit(1);

    if (!retRow) {
      throw new DomainException('RESOURCE_NOT_FOUND', 'Return request not found.');
    }

    const retItems = await tx
      .select({
        retItem: returnItems,
        orderItem: orderItems,
      })
      .from(returnItems)
      .innerJoin(orderItems, eq(orderItems.id, returnItems.orderItemId))
      .where(
        and(
          eq(returnItems.tenantId, input.tenantId),
          eq(returnItems.returnRequestId, retRow.returnReq.id),
        ),
      );

    let codCollectedOrDelivered = retRow.orderRow.paymentMethod !== 'COD';
    if (!codCollectedOrDelivered) {
      if (retRow.orderRow.status === 'DELIVERED') {
        codCollectedOrDelivered = true;
      } else {
        const deliveredHistory = await tx
          .select({ id: orderStatusHistory.id })
          .from(orderStatusHistory)
          .where(
            and(
              eq(orderStatusHistory.tenantId, input.tenantId),
              eq(orderStatusHistory.orderId, retRow.orderRow.id),
              eq(orderStatusHistory.toStatus, 'DELIVERED'),
            ),
          )
          .limit(1);

        if (deliveredHistory[0]) {
          codCollectedOrDelivered = true;
        } else {
          const deliveredShip = await tx
            .select({ id: shipments.id })
            .from(shipments)
            .where(
              and(
                eq(shipments.tenantId, input.tenantId),
                eq(shipments.orderId, retRow.orderRow.id),
                eq(shipments.status, 'DELIVERED'),
              ),
            )
            .limit(1);

          if (deliveredShip[0]) {
            codCollectedOrDelivered = true;
          } else {
            const settlements = await tx
              .select({ codCollectedMinor: courierSettlements.codCollectedMinor })
              .from(courierSettlements)
              .innerJoin(shipments, eq(shipments.id, courierSettlements.shipmentId))
              .where(
                and(
                  eq(courierSettlements.tenantId, input.tenantId),
                  eq(shipments.orderId, retRow.orderRow.id),
                ),
              )
              .limit(1);
            if ((settlements[0]?.codCollectedMinor ?? 0) > 0) {
              codCollectedOrDelivered = true;
            }
          }
        }
      }
    }

    const rawEligible = computeEligibleRefundMinor({
      orderStatus: retRow.orderRow.status as OrderStatus,
      paymentMethod: retRow.orderRow.paymentMethod as PaymentMethod,
      codCollectedOrDelivered,
      items: retItems.map((ri) => ({
        lineTotalMinor: ri.orderItem.lineTotalMinor,
        orderedQty: ri.orderItem.quantity,
        returnQty: ri.retItem.quantityReceived ?? ri.retItem.quantityRequested,
      })),
      includeDeliveryFee: input.includeDeliveryFee,
      deliveryFeeMinor: retRow.orderRow.deliveryFeeMinor,
    });

    // Never exceed actual order net paid total (e.g. when order discount reduced item sum)
    const maxOrderCap = input.includeDeliveryFee
      ? retRow.orderRow.totalMinor
      : Math.max(0, retRow.orderRow.totalMinor - retRow.orderRow.deliveryFeeMinor);

    return {
      eligibleAmountMinor: Math.min(rawEligible, maxOrderCap),
      codCollectedOrDelivered,
      orderId: retRow.orderRow.id,
      orderStatus: retRow.orderRow.status as OrderStatus,
      paymentMethod: retRow.orderRow.paymentMethod as PaymentMethod,
    };
  }
}
