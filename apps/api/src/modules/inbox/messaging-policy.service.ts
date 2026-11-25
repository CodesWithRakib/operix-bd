import { Injectable } from '@nestjs/common';
import {
  computeConversationWindows,
  evaluateOutboundMessagingPolicy,
  type ChannelType,
  type ConnectionStatus,
  type MessageType,
  type OutboundPolicyEvaluation,
} from '@operix/contracts';
import { DomainException } from '../../common/errors/domain.exception.js';

@Injectable()
export class MessagingPolicyService {
  evaluate(input: {
    channel: ChannelType;
    connectionStatus: ConnectionStatus;
    messageType: MessageType;
    lastCustomerMessageAt: Date | null;
    useHumanAgentTag?: boolean;
    isAutomatedSender?: boolean;
    hasTemplateName?: boolean;
    now?: Date;
  }): OutboundPolicyEvaluation {
    return evaluateOutboundMessagingPolicy(input);
  }

  assertCanSendOutbound(input: {
    channel: ChannelType;
    connectionStatus: ConnectionStatus;
    messageType: MessageType;
    lastCustomerMessageAt: Date | null;
    useHumanAgentTag?: boolean;
    isAutomatedSender?: boolean;
    hasTemplateName?: boolean;
    now?: Date;
  }): { windowExpiresAt: string | null; humanAgentEligibleUntil: string | null } {
    const decision = evaluateOutboundMessagingPolicy(input);
    if (!decision.allowed) {
      throw new DomainException(decision.errorCode, decision.messageEn, {
        reasonCode: decision.reasonCode,
        messageBn: decision.messageBn,
        windowExpiresAt: decision.windowExpiresAt,
        humanAgentEligibleUntil: decision.humanAgentEligibleUntil,
      });
    }
    return {
      windowExpiresAt: decision.windowExpiresAt,
      humanAgentEligibleUntil: decision.humanAgentEligibleUntil,
    };
  }

  getWindowTimestamps(channel: ChannelType, lastCustomerMessageAt: Date | null): {
    windowExpiresAt: string | null;
    humanAgentEligibleUntil: string | null;
  } {
    const { windowExpiresAt, humanAgentEligibleUntil } = computeConversationWindows(
      channel,
      lastCustomerMessageAt,
    );
    return {
      windowExpiresAt: windowExpiresAt?.toISOString() ?? null,
      humanAgentEligibleUntil: humanAgentEligibleUntil?.toISOString() ?? null,
    };
  }
}
