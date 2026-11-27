import type { PermissionKey } from '@operix/contracts';
import {
  Activity,
  Banknote,
  BarChart3,
  Bell,
  BookOpen,
  Boxes,
  Briefcase,
  Building2,
  CalendarClock,
  CheckCheck,
  CheckSquare,
  ClipboardCheck,
  Clock,
  CreditCard,
  Database,
  FileCheck2,
  FileSearch,
  FileSignature,
  FileText,
  Flag,
  FolderTree,
  GitBranch,
  Inbox,
  Kanban,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  Megaphone,
  MessageSquareDot,
  Package,
  PhoneCall,
  Play,
  Plug,
  Receipt,
  RotateCcw,
  Settings2,
  Share2,
  Shield,
  ShieldAlert,
  ShoppingBag,
  ShoppingCart,
  TrendingUp,
  Truck,
  UserCheck,
  UserRound,
  Users,
  UsersRound,
  Wallet,
  Webhook,
  type LucideIcon,
} from 'lucide-react';

export interface WorkspaceNavItem {
  href: string;
  labelKey:
    | 'navDashboard'
    | 'navInboxAll'
    | 'navInboxAssigned'
    | 'navInboxUnassigned'
    | 'navCustomers'
    | 'navOrders'
    | 'navVerification'
    | 'navCourier'
    | 'navReturns'
    | 'navProducts'
    | 'navInventory'
    | 'navLeads'
    | 'navPipeline'
    | 'navProposals'
    | 'navContracts'
    | 'navClients'
    | 'navSubscriptions'
    | 'navPlans'
    | 'navFinanceOverview'
    | 'navFinanceInvoices'
    | 'navFinancePayments'
    | 'navFinanceExpenses'
    | 'navFinancePayroll'
    | 'navFinanceProfitability'
    | 'navCampaigns'
    | 'navReferrals'
    | 'navKnowledgeArticles'
    | 'navKnowledgeCategories'
    | 'navAutomationWorkflows'
    | 'navAutomationRuns'
    | 'navWorkforceEmployees'
    | 'navWorkforceTeams'
    | 'navWorkforceShifts'
    | 'navWorkforceAttendance'
    | 'navWorkforceTasks'
    | 'navQualityReviews'
    | 'navQualitySla'
    | 'navQualityReports'
    | 'navSupportTickets'
    | 'navReportsOperations'
    | 'navReportsOrders'
    | 'navReportsCourier'
    | 'navReportsStaff'
    | 'navReportsClients'
    | 'navPortal'
    | 'navPortalApprovals'
    | 'navPortalInbox'
    | 'navPortalOrders'
    | 'navPortalCourier'
    | 'navPortalReturns'
    | 'navPortalProducts'
    | 'navPortalCustomers'
    | 'navPortalTickets'
    | 'navPortalNotifications'
    | 'navPortalChannels'
    | 'navPortalTeam'
    | 'navPortalAgreement'
    | 'navPortalSettingsBusiness'
    | 'navPortalSettingsHours'
    | 'navPortalSettingsNotifications'
    | 'navPortalSubscription'
    | 'navPortalInvoices'
    | 'navPortalReports'
    | 'navProfile'
    | 'navSecurity'
    | 'navRoles'
    | 'navPermissions'
    | 'navAuditLogs'
    | 'navNotifications'
    | 'navNotificationSettings'
    | 'navNotificationTemplates'
    | 'navPlatformOverview'
    | 'navPlatformUsers'
    | 'navPlatformTenants'
    | 'navPlatformPlans'
    | 'navPlatformIntegrations'
    | 'navPlatformJobs'
    | 'navPlatformWebhooks'
    | 'navPlatformFeatureFlags'
    | 'navPlatformBackups'
    | 'navPlatformSecurityEvents'
    | 'navPlatformAuditLogs';
  icon: LucideIcon;
  requiredPerm?: PermissionKey;
  requiredAnyPerms?: readonly PermissionKey[];
  staffOnly?: boolean;
  clientAllowed?: boolean;
}

export interface WorkspaceNavGroup {
  id: string;
  labelKey:
    | 'groupOperations'
    | 'groupInbox'
    | 'groupCrm'
    | 'groupClients'
    | 'groupFinance'
    | 'groupMarketing'
    | 'groupAutomation'
    | 'groupWorkforce'
    | 'groupQuality'
    | 'groupSupport'
    | 'groupReports'
    | 'groupPortal'
    | 'groupGovernance'
    | 'groupPlatform';
  items: readonly WorkspaceNavItem[];
}

export const WORKSPACE_NAV_GROUPS: readonly WorkspaceNavGroup[] = [
  {
    id: 'overview',
    labelKey: 'groupOperations',
    items: [
      {
        href: '/app/dashboard',
        labelKey: 'navDashboard',
        icon: LayoutDashboard,
        staffOnly: true,
      },
      {
        href: '/app/operations/customers',
        labelKey: 'navCustomers',
        icon: UserRound,
        requiredPerm: 'customers.read',
        staffOnly: true,
      },
      {
        href: '/app/operations/orders',
        labelKey: 'navOrders',
        icon: ShoppingCart,
        requiredPerm: 'orders.read',
        staffOnly: true,
      },
      {
        href: '/app/operations/verification',
        labelKey: 'navVerification',
        icon: PhoneCall,
        requiredPerm: 'verification.tasks.read',
        staffOnly: true,
      },
      {
        href: '/app/operations/courier',
        labelKey: 'navCourier',
        icon: Truck,
        requiredPerm: 'courier.shipments.read',
        staffOnly: true,
      },
      {
        href: '/app/operations/returns',
        labelKey: 'navReturns',
        icon: RotateCcw,
        requiredPerm: 'returns.read',
        staffOnly: true,
      },
      {
        href: '/app/operations/products',
        labelKey: 'navProducts',
        icon: ShoppingBag,
        requiredPerm: 'catalog.products.read',
        staffOnly: true,
      },
      {
        href: '/app/operations/inventory',
        labelKey: 'navInventory',
        icon: Boxes,
        requiredPerm: 'catalog.products.read',
        staffOnly: true,
      },
    ],
  },
  {
    id: 'inbox',
    labelKey: 'groupInbox',
    items: [
      {
        href: '/app/inbox/all',
        labelKey: 'navInboxAll',
        icon: Inbox,
        requiredPerm: 'inbox.conversations.read',
        staffOnly: true,
      },
      {
        href: '/app/inbox/assigned',
        labelKey: 'navInboxAssigned',
        icon: UserCheck,
        requiredPerm: 'inbox.conversations.read',
        staffOnly: true,
      },
      {
        href: '/app/inbox/unassigned',
        labelKey: 'navInboxUnassigned',
        icon: MessageSquareDot,
        requiredPerm: 'inbox.conversations.assign',
        staffOnly: true,
      },
    ],
  },
  {
    id: 'crm',
    labelKey: 'groupCrm',
    items: [
      {
        href: '/app/crm/leads',
        labelKey: 'navLeads',
        icon: Briefcase,
        requiredPerm: 'crm.leads.read',
        staffOnly: true,
      },
      {
        href: '/app/crm/pipeline',
        labelKey: 'navPipeline',
        icon: Kanban,
        requiredPerm: 'crm.leads.read',
        staffOnly: true,
      },
      {
        href: '/app/crm/proposals',
        labelKey: 'navProposals',
        icon: FileText,
        requiredPerm: 'crm.leads.read',
        staffOnly: true,
      },
      {
        href: '/app/crm/contracts',
        labelKey: 'navContracts',
        icon: FileSignature,
        requiredPerm: 'crm.leads.read',
        staffOnly: true,
      },
    ],
  },
  {
    id: 'clients',
    labelKey: 'groupClients',
    items: [
      {
        href: '/app/clients',
        labelKey: 'navClients',
        icon: Building2,
        requiredPerm: 'clients.read',
        staffOnly: true,
      },
      {
        href: '/app/subscriptions',
        labelKey: 'navSubscriptions',
        icon: CreditCard,
        requiredPerm: 'subscriptions.read',
        staffOnly: true,
      },
      {
        href: '/app/subscriptions/plans',
        labelKey: 'navPlans',
        icon: Package,
        requiredPerm: 'subscriptions.read',
        staffOnly: true,
      },
    ],
  },
  {
    id: 'finance',
    labelKey: 'groupFinance',
    items: [
      {
        href: '/app/finance/overview',
        labelKey: 'navFinanceOverview',
        icon: TrendingUp,
        requiredPerm: 'reports.finance.read',
        staffOnly: true,
      },
      {
        href: '/app/finance/invoices',
        labelKey: 'navFinanceInvoices',
        icon: Receipt,
        requiredPerm: 'billing.invoices.read',
        staffOnly: true,
      },
      {
        href: '/app/finance/payments',
        labelKey: 'navFinancePayments',
        icon: Wallet,
        requiredPerm: 'billing.payments.read',
        staffOnly: true,
      },
      {
        href: '/app/finance/expenses',
        labelKey: 'navFinanceExpenses',
        icon: Banknote,
        requiredPerm: 'finance.expenses.read',
        staffOnly: true,
      },
      {
        href: '/app/finance/payroll',
        labelKey: 'navFinancePayroll',
        icon: Users,
        requiredPerm: 'finance.payroll.manage',
        staffOnly: true,
      },
      {
        href: '/app/finance/profitability',
        labelKey: 'navFinanceProfitability',
        icon: BarChart3,
        requiredPerm: 'reports.finance.read',
        staffOnly: true,
      },
    ],
  },
  {
    id: 'marketing',
    labelKey: 'groupMarketing',
    items: [
      {
        href: '/app/marketing/campaigns',
        labelKey: 'navCampaigns',
        icon: Megaphone,
        requiredPerm: 'marketing.campaigns.manage',
        staffOnly: true,
      },
      {
        href: '/app/marketing/referrals',
        labelKey: 'navReferrals',
        icon: Share2,
        requiredPerm: 'marketing.campaigns.manage',
        staffOnly: true,
      },
    ],
  },
  {
    id: 'automation',
    labelKey: 'groupAutomation',
    items: [
      {
        href: '/app/knowledge/articles',
        labelKey: 'navKnowledgeArticles',
        icon: BookOpen,
        requiredPerm: 'knowledge.articles.read',
        staffOnly: true,
      },
      {
        href: '/app/knowledge/categories',
        labelKey: 'navKnowledgeCategories',
        icon: FolderTree,
        requiredPerm: 'knowledge.articles.read',
        staffOnly: true,
      },
      {
        href: '/app/automation/workflows',
        labelKey: 'navAutomationWorkflows',
        icon: GitBranch,
        requiredPerm: 'automation.workflows.read',
        staffOnly: true,
      },
      {
        href: '/app/automation/runs',
        labelKey: 'navAutomationRuns',
        icon: Play,
        requiredPerm: 'automation.workflows.read',
        staffOnly: true,
      },
    ],
  },
  {
    id: 'workforce',
    labelKey: 'groupWorkforce',
    items: [
      {
        href: '/app/workforce/employees',
        labelKey: 'navWorkforceEmployees',
        icon: Users,
        requiredPerm: 'workforce.employees.read',
        staffOnly: true,
      },
      {
        href: '/app/workforce/teams',
        labelKey: 'navWorkforceTeams',
        icon: UsersRound,
        requiredPerm: 'workforce.employees.read',
        staffOnly: true,
      },
      {
        href: '/app/workforce/shifts',
        labelKey: 'navWorkforceShifts',
        icon: CalendarClock,
        requiredPerm: 'workforce.employees.read',
        staffOnly: true,
      },
      {
        href: '/app/workforce/attendance',
        labelKey: 'navWorkforceAttendance',
        icon: ClipboardCheck,
        requiredPerm: 'workforce.employees.read',
        staffOnly: true,
      },
      {
        href: '/app/workforce/tasks',
        labelKey: 'navWorkforceTasks',
        icon: CheckSquare,
        requiredPerm: 'tasks.read',
        staffOnly: true,
      },
    ],
  },
  {
    id: 'quality',
    labelKey: 'groupQuality',
    items: [
      {
        href: '/app/quality/reviews',
        labelKey: 'navQualityReviews',
        icon: ClipboardCheck,
        requiredPerm: 'qa.reviews.read',
        staffOnly: true,
      },
      {
        href: '/app/quality/sla',
        labelKey: 'navQualitySla',
        icon: Clock,
        requiredPerm: 'sla.policies.manage',
        staffOnly: true,
      },
      {
        href: '/app/quality/reports',
        labelKey: 'navQualityReports',
        icon: BarChart3,
        requiredPerm: 'qa.reviews.read',
        staffOnly: true,
      },
    ],
  },
  {
    id: 'support',
    labelKey: 'groupSupport',
    items: [
      {
        href: '/app/support/tickets',
        labelKey: 'navSupportTickets',
        icon: LifeBuoy,
        requiredPerm: 'support.tickets.read',
        staffOnly: true,
      },
    ],
  },
  {
    id: 'reports',
    labelKey: 'groupReports',
    items: [
      {
        href: '/app/reports/operations',
        labelKey: 'navReportsOperations',
        icon: BarChart3,
        requiredPerm: 'reports.operations.read',
        staffOnly: true,
      },
      {
        href: '/app/reports/orders',
        labelKey: 'navReportsOrders',
        icon: ShoppingCart,
        requiredPerm: 'reports.operations.read',
        staffOnly: true,
      },
      {
        href: '/app/reports/courier',
        labelKey: 'navReportsCourier',
        icon: Truck,
        requiredPerm: 'reports.operations.read',
        staffOnly: true,
      },
      {
        href: '/app/reports/staff',
        labelKey: 'navReportsStaff',
        icon: Users,
        requiredPerm: 'reports.operations.read',
        staffOnly: true,
      },
      {
        href: '/app/reports/clients',
        labelKey: 'navReportsClients',
        icon: Building2,
        requiredPerm: 'reports.operations.read',
        staffOnly: true,
      },
    ],
  },
  {
    id: 'portal',
    labelKey: 'groupPortal',
    items: [
      {
        href: '/portal/dashboard',
        labelKey: 'navPortal',
        icon: Building2,
        requiredAnyPerms: [
          'clients.read',
          'subscriptions.read',
          'portal.approvals.decide',
          'reports.operations.read',
        ],
        clientAllowed: true,
      },
      {
        href: '/portal/approvals',
        labelKey: 'navPortalApprovals',
        icon: CheckCheck,
        requiredPerm: 'portal.approvals.decide',
        clientAllowed: true,
      },
      {
        href: '/portal/inbox',
        labelKey: 'navPortalInbox',
        icon: MessageSquareDot,
        requiredPerm: 'inbox.conversations.read',
        clientAllowed: true,
      },
      {
        href: '/portal/customers',
        labelKey: 'navPortalCustomers',
        icon: UserRound,
        requiredPerm: 'customers.read',
        clientAllowed: true,
      },
      {
        href: '/portal/orders',
        labelKey: 'navPortalOrders',
        icon: ShoppingCart,
        requiredPerm: 'orders.read',
        clientAllowed: true,
      },
      {
        href: '/portal/courier',
        labelKey: 'navPortalCourier',
        icon: Truck,
        requiredPerm: 'courier.shipments.read',
        clientAllowed: true,
      },
      {
        href: '/portal/returns',
        labelKey: 'navPortalReturns',
        icon: RotateCcw,
        requiredPerm: 'returns.read',
        clientAllowed: true,
      },
      {
        href: '/portal/products',
        labelKey: 'navPortalProducts',
        icon: ShoppingBag,
        requiredPerm: 'catalog.products.read',
        clientAllowed: true,
      },
      {
        href: '/portal/settings/channels',
        labelKey: 'navPortalChannels',
        icon: Plug,
        requiredPerm: 'channels.read',
        clientAllowed: true,
      },
      {
        href: '/portal/tickets',
        labelKey: 'navPortalTickets',
        icon: LifeBuoy,
        requiredPerm: 'support.tickets.read',
        clientAllowed: true,
      },
      {
        href: '/portal/notifications',
        labelKey: 'navPortalNotifications',
        icon: Bell,
        requiredAnyPerms: ['portal.approvals.decide', 'clients.read', 'support.tickets.read'],
        clientAllowed: true,
      },
      {
        href: '/portal/team',
        labelKey: 'navPortalTeam',
        icon: Users,
        requiredPerm: 'portal.members.manage',
        clientAllowed: true,
      },
      {
        href: '/portal/agreement',
        labelKey: 'navPortalAgreement',
        icon: FileCheck2,
        requiredPerm: 'clients.read',
        clientAllowed: true,
      },
      {
        href: '/portal/settings/business',
        labelKey: 'navPortalSettingsBusiness',
        icon: Settings2,
        requiredPerm: 'clients.read',
        clientAllowed: true,
      },
      {
        href: '/portal/settings/business-hours',
        labelKey: 'navPortalSettingsHours',
        icon: Clock,
        requiredPerm: 'clients.read',
        clientAllowed: true,
      },
      {
        href: '/portal/settings/notifications',
        labelKey: 'navPortalSettingsNotifications',
        icon: Bell,
        requiredPerm: 'notifications.read',
        clientAllowed: true,
      },
      {
        href: '/portal/subscription',
        labelKey: 'navPortalSubscription',
        icon: Package,
        requiredPerm: 'subscriptions.read',
        clientAllowed: true,
      },
      {
        href: '/portal/invoices',
        labelKey: 'navPortalInvoices',
        icon: Receipt,
        requiredPerm: 'billing.invoices.read',
        clientAllowed: true,
      },
      {
        href: '/portal/reports',
        labelKey: 'navPortalReports',
        icon: BarChart3,
        requiredPerm: 'reports.operations.read',
        clientAllowed: true,
      },
    ],
  },
  {
    id: 'governance',
    labelKey: 'groupGovernance',
    items: [
      {
        href: '/app/settings/profile',
        labelKey: 'navProfile',
        icon: UserCheck,
        clientAllowed: true,
      },
      {
        href: '/app/settings/security',
        labelKey: 'navSecurity',
        icon: Shield,
        clientAllowed: true,
      },
      {
        href: '/app/settings/roles',
        labelKey: 'navRoles',
        icon: KeyRound,
        requiredPerm: 'security.audit.read',
        staffOnly: true,
      },
      {
        href: '/app/settings/permissions',
        labelKey: 'navPermissions',
        icon: Activity,
        requiredPerm: 'security.audit.read',
        staffOnly: true,
      },
      {
        href: '/app/settings/audit-logs',
        labelKey: 'navAuditLogs',
        icon: FileSearch,
        requiredPerm: 'security.audit.read',
        clientAllowed: true,
      },
      {
        href: '/app/notifications',
        labelKey: 'navNotifications',
        icon: Bell,
        requiredPerm: 'notifications.read',
        staffOnly: true,
      },
      {
        href: '/app/settings/notifications',
        labelKey: 'navNotificationSettings',
        icon: Bell,
        requiredPerm: 'notifications.read',
        staffOnly: true,
      },
      {
        href: '/app/settings/templates',
        labelKey: 'navNotificationTemplates',
        icon: FileText,
        requiredPerm: 'notifications.templates.manage',
        staffOnly: true,
      },
    ],
  },
  {
    id: 'platform',
    labelKey: 'groupPlatform',
    items: [
      {
        href: '/platform/overview',
        labelKey: 'navPlatformOverview',
        icon: LayoutDashboard,
        requiredPerm: 'platform.dashboard.read',
        staffOnly: true,
      },
      {
        href: '/platform/users',
        labelKey: 'navPlatformUsers',
        icon: Users,
        requiredPerm: 'platform.users.read',
        staffOnly: true,
      },
      {
        href: '/platform/tenants',
        labelKey: 'navPlatformTenants',
        icon: Building2,
        requiredPerm: 'platform.tenants.read',
        staffOnly: true,
      },
      {
        href: '/platform/plans',
        labelKey: 'navPlatformPlans',
        icon: CreditCard,
        requiredPerm: 'subscriptions.plans.manage',
        staffOnly: true,
      },
      {
        href: '/platform/integrations',
        labelKey: 'navPlatformIntegrations',
        icon: Plug,
        requiredPerm: 'platform.integrations.manage',
        staffOnly: true,
      },
      {
        href: '/platform/jobs',
        labelKey: 'navPlatformJobs',
        icon: RotateCcw,
        requiredPerm: 'platform.jobs.read',
        staffOnly: true,
      },
      {
        href: '/platform/webhooks',
        labelKey: 'navPlatformWebhooks',
        icon: Webhook,
        requiredPerm: 'platform.integrations.manage',
        staffOnly: true,
      },
      {
        href: '/platform/feature-flags',
        labelKey: 'navPlatformFeatureFlags',
        icon: Flag,
        requiredPerm: 'platform.feature_flags.manage',
        staffOnly: true,
      },
      {
        href: '/platform/backups',
        labelKey: 'navPlatformBackups',
        icon: Database,
        requiredPerm: 'platform.backups.read',
        staffOnly: true,
      },
      {
        href: '/platform/security-events',
        labelKey: 'navPlatformSecurityEvents',
        icon: ShieldAlert,
        requiredPerm: 'security.audit.read',
        staffOnly: true,
      },
      {
        href: '/platform/audit-logs',
        labelKey: 'navPlatformAuditLogs',
        icon: FileSearch,
        requiredPerm: 'security.audit.read',
        staffOnly: true,
      },
    ],
  },
];
