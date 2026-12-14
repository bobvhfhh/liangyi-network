import {
  defaultDnsForm,
  defaultFirewallForm,
  defaultPageRuleForm,
  defaultSpeedForm,
} from "./constants.js";
import { setCloudflareAccountId, setCsrfToken } from "./api.js";

export function createCloudflareAccountDraft(cloudflareName = "主账号") {
  return { apiToken: "", authType: "api_token", cfApiKey: "", cfEmail: "", cloudflareName };
}

export const state = {
  checkingSession: true,
  connectingSession: false,
  selectingCloudflareAccount: false,
  connected: false,
  sessionAuthenticated: false,
  sessionEmail: "",
  sessionHasServerCredentials: false,
  sessionExpiresAt: "",
  sessionSource: "",
  csrfToken: "",
  sessionError: "",
  loginRequired: false,
  setupRequired: false,
  setupLoadingSecret: false,
  setupLoginSubmitting: false,
  setupSubmitting: false,
  setupSecret: "",
  setupOtpAuthUrl: "",
  setupToken: "",
  setupStep: "admin",
  setupCloudflareAccounts: [
    createCloudflareAccountDraft(),
    createCloudflareAccountDraft("备用账号"),
    createCloudflareAccountDraft("第三账号"),
  ],
  cloudflareAccounts: [],
  cloudflareAccountDialogOpen: false,
  cloudflareAccountSaving: false,
  cloudflareAccountError: "",
  activeCloudflareAccount: null,
  activeCloudflareAccountId: "",
  cloudflareDataGeneration: 0,
  mainSection: "domain",
  about: {
    loading: false,
    checking: false,
    starting: false,
    polling: false,
    reconnecting: false,
    updater: null,
    current: null,
    update: null,
    error: "",
    notice: "",
  },
  view: "domains",
  zoneSection: "dns",
  zoneViewGeneration: 0,
  zoneViewIdentity: "",
  zones: [],
  selectedZone: null,
  analytics: null,
  analyticsRange: "7d",
  analyticsStartDate: "",
  analyticsEndDate: "",
  pageRules: [],
  sslSettings: null,
  sslWarnings: [],
  customCertificates: [],
  originCertificates: [],
  originCertificateCreated: null,
  universalSsl: null,
  certificateWarnings: [],
  dnsRecords: [],
  cacheSettings: null,
  cacheWarnings: [],
  firewallRules: [],
  firewallRulesets: null,
  firewallLegacyAvailable: true,
  firewallWarnings: [],
  loadingZones: true,
  loadingAnalytics: false,
  loadingPageRules: false,
  loadingSslSettings: false,
  loadingCertificates: false,
  loadingDns: false,
  loadingCacheSettings: false,
  loadingFirewallRules: false,
  addingDomain: false,
  domainDraft: "",
  nameserverZone: null,
  nameserverGeneration: 0,
  nameserverLoading: false,
  nameserverNotice: "",
  saas: createSaasState(),
  freeDomains: createFreeDomainsState(),
  zoneError: "",
  analyticsError: "",
  pageRulesError: "",
  sslError: "",
  certificateError: "",
  dnsError: "",
  cacheError: "",
  firewallError: "",
  notice: "",
  dnsFormOpen: false,
  dnsBulkFormOpen: false,
  dnsBulkText: "",
  dnsSearchQuery: "",
  dnsSearchZoneId: "",
  selectedDnsRecordIds: [],
  savingDns: false,
  savingDnsBulk: false,
  deletingDnsBulk: false,
  savingCacheSettings: false,
  savingSslSettings: false,
  savingCertificate: false,
  purgingCache: false,
  savingFirewallRule: false,
  savingRulesetRule: false,
  savingPageRule: false,
  deletingFirewallRuleId: "",
  deletingPageRuleId: "",
  deletingCertificateId: "",
  updatingFirewallRuleId: "",
  updatingPageRuleId: "",
  editingFirewallRuleId: "",
  editingPageRuleId: "",
  showFirewallExamples: false,
  dnsForm: { ...defaultDnsForm },
  firewallForm: { ...defaultFirewallForm },
  pageRuleForm: { ...defaultPageRuleForm },
  speedStep: "domains",
  speedProgress: 0,
  speedDeploying: false,
  speedDomainsOpen: false,
  speedDomainDeleteId: "",
  speedDomainsLoading: false,
  speedNotice: "",
  speedForm: { ...defaultSpeedForm },
  speedAcceleratedDomains: [],
  automationZoneId: "",
  automationPreset: "",
  automationState: null,
  automationLoading: false,
  automationApplying: false,
  automationNotice: "",
  automationPendingKey: "",
  workersAccountId: "",
  workersAccounts: [],
  workersList: [],
  workersDomains: [],
  workersWarnings: [],
  workersLoading: false,
  workersLoaded: false,
  workersNotice: "",
  workersModal: "",
  workersActiveName: "",
  workersActiveTab: "code",
  workersActiveDetail: null,
  workersCreateName: "",
  workersScriptDraft: null,
  workersScript: "",
  workersLoadingDetail: false,
  workersSaving: false,
  workersPendingKey: "",
  workersRouteZoneId: "",
  workersRoutes: [],
  workersRoutesLoading: false,
  workersDomainZoneId: "",
  workersPreferredZoneId: "",
  workersPreferredPattern: "",
  workersPreferredHostname: "",
  workersBindingFormOpen: false,
  workersCronDraft: "",
  workersSecretDraftName: "",
  workersTailInfo: null,
  workersDeleteName: "",
  workersDeleteConfirm: "",
  developerResourceType: "",
  developerResourceAccountId: "",
  developerResourceAccounts: [],
  developerResourceItems: [],
  developerResourceActiveId: "",
  developerResourceDetail: null,
  developerResourceDetailLoading: false,
  developerResourceDetailNotice: "",
  developerResourceSqlDraft: "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name;",
  developerResourceKvKey: "",
  developerResourceKvValue: "",
  developerResourceKvDraft: null,
  developerResourceR2Key: "",
  developerResourceR2Content: "",
  developerResourceTunnelToken: null,
  developerResourceLoading: false,
  developerResourceLoadedType: "",
  developerResourceNotice: "",
  developerResourceSaving: false,
  developerResourceModal: "",
  developerResourceDeleteId: "",
  developerResourceDeleteName: "",
  developerResourceDeleteConfirm: "",
  workerTemplates: [],
  workerTemplateModal: "",
  workerTemplateNotice: "",
  operationHistory: [],
  operationHistoryFilters: {
    modules: [],
    statuses: [],
  },
  operationHistoryLoading: false,
  operationHistoryNotice: "",
  operationHistoryModule: "",
  operationHistoryStatus: "",
  operationHistoryLimit: "80",
};

export function resetSessionState() {
  setCsrfToken("");
  setCloudflareAccountId("");
  state.checkingSession = false;
  state.connectingSession = false;
  state.connected = false;
  state.sessionAuthenticated = false;
  state.sessionError = "";
  state.sessionExpiresAt = "";
  state.sessionSource = "";
  state.csrfToken = "";
  state.sessionEmail = "";
  state.sessionHasServerCredentials = false;
  state.loginRequired = false;
  state.setupRequired = false;
  state.setupLoadingSecret = false;
  state.setupLoginSubmitting = false;
  state.setupSubmitting = false;
  state.setupSecret = "";
  state.setupOtpAuthUrl = "";
  state.setupToken = "";
  state.setupStep = "admin";
  state.setupCloudflareAccounts = [
    createCloudflareAccountDraft(),
    createCloudflareAccountDraft("备用账号"),
    createCloudflareAccountDraft("第三账号"),
  ];
  state.cloudflareAccounts = [];
  state.cloudflareAccountDialogOpen = false;
  state.cloudflareAccountSaving = false;
  state.cloudflareAccountError = "";
  state.activeCloudflareAccount = null;
  state.activeCloudflareAccountId = "";
  state.selectingCloudflareAccount = false;
  resetCloudflareAccountData();
}

export function resetCloudflareAccountData() {
  state.cloudflareDataGeneration += 1;
  state.zoneViewIdentity = "";
  resetZoneData();
  state.mainSection = "domain";
  state.view = "domains";
  state.zoneSection = "dns";
  state.selectedZone = null;
  state.zones = [];
  state.loadingZones = true;
  state.addingDomain = false;
  state.domainDraft = "";
  resetNameservers();
  state.saas = createSaasState();
  state.freeDomains = createFreeDomainsState();
  state.zoneError = "";
  resetSpeedState();
  resetAutomationState();
  resetWorkersState();
  resetDeveloperResourcesState();
  resetOperationHistoryState();
}

export function resetDnsForm() {
  state.dnsForm = { ...defaultDnsForm };
  state.dnsFormOpen = false;
}

export function resetNameservers() {
  state.nameserverGeneration += 1;
  state.nameserverZone = null;
  state.nameserverLoading = false;
  state.nameserverNotice = "";
}

function createSaasState() {
  return { zoneId: "", overview: null, loading: false, saving: false, loaded: false, notice: "", fallbackDraft: null, cnameDraft: "", hostnameDraft: "", methodDraft: "http", deleteId: "" };
}
export function createProviderRecordDraft() {
  return { id: "", type: "A", name: "@", content: "", ttl: "600", priority: "10" };
}
function createFreeDomainsState() {
  return { accounts: [], accountId: "", domains: [], domainName: "", records: [], loaded: false, recordsLoaded: false, loading: false, saving: false, notice: "", accountProvider: "dnshe", accountFormOpen: null, accountNameDraft: "", importDraft: { name: "", expiresAt: "", nameServers: "" }, recordDraft: createProviderRecordDraft() };
}

export function invalidateDomainToolsView() {
  state.saas.loading = false;
  state.saas.saving = false;
  state.saas.loaded = false;
  state.saas.deleteId = "";
  state.freeDomains.loading = false;
  state.freeDomains.saving = false;
  state.freeDomains.loaded = false;
  state.freeDomains.recordsLoaded = false;
}

export function resetZoneData() {
  state.zoneViewGeneration += 1;
  state.analytics = null;
  state.analyticsRange = "7d";
  state.analyticsStartDate = "";
  state.analyticsEndDate = "";
  state.pageRules = [];
  state.sslSettings = null;
  state.sslWarnings = [];
  state.customCertificates = [];
  state.originCertificates = [];
  state.originCertificateCreated = null;
  state.universalSsl = null;
  state.certificateWarnings = [];
  state.dnsRecords = [];
  state.cacheSettings = null;
  state.cacheWarnings = [];
  state.firewallRules = [];
  state.firewallRulesets = null;
  state.firewallLegacyAvailable = true;
  state.firewallWarnings = [];
  for (const key of [
    "loadingAnalytics", "loadingPageRules", "loadingSslSettings", "loadingCertificates",
    "loadingDns", "loadingCacheSettings", "loadingFirewallRules", "savingDns",
    "savingDnsBulk", "deletingDnsBulk", "savingCacheSettings", "savingSslSettings",
    "savingCertificate", "purgingCache", "savingFirewallRule", "savingRulesetRule",
    "savingPageRule",
  ]) state[key] = false;
  for (const key of [
    "analyticsError", "pageRulesError", "sslError", "certificateError", "dnsError",
    "cacheError", "firewallError", "notice", "dnsSearchQuery", "dnsSearchZoneId",
    "deletingFirewallRuleId", "deletingPageRuleId", "deletingCertificateId",
    "updatingFirewallRuleId", "updatingPageRuleId",
  ]) state[key] = "";
  state.selectedDnsRecordIds = [];
  resetDnsForm();
  resetDnsBulkForm();
  resetFirewallForm();
  resetPageRuleForm();
}

export function resetDnsBulkForm() {
  state.dnsBulkFormOpen = false;
  state.dnsBulkText = "";
}

export function resetFirewallForm() {
  state.firewallForm = { ...defaultFirewallForm };
  state.editingFirewallRuleId = "";
  state.showFirewallExamples = false;
}

export function resetPageRuleForm() {
  state.pageRuleForm = { ...defaultPageRuleForm };
  state.editingPageRuleId = "";
}

export function resetSpeedForm() {
  state.speedForm = { ...defaultSpeedForm };
  state.speedProgress = 0;
  state.speedNotice = "";
}

export function resetSpeedState() {
  resetSpeedForm();
  state.speedStep = "domains";
  state.speedDeploying = false;
  state.speedDomainsOpen = false;
  state.speedDomainDeleteId = "";
  state.speedDomainsLoading = false;
  state.speedAcceleratedDomains = [];
}

export function resetAutomationState() {
  state.automationZoneId = "";
  state.automationPreset = "";
  state.automationState = null;
  state.automationLoading = false;
  state.automationApplying = false;
  state.automationNotice = "";
  state.automationPendingKey = "";
}

export function resetWorkersState() {
  state.workersAccountId = "";
  state.workersAccounts = [];
  state.workersList = [];
  state.workersDomains = [];
  state.workersWarnings = [];
  state.workersLoading = false;
  state.workersLoaded = false;
  state.workersNotice = "";
  state.workersModal = "";
  state.workersActiveName = "";
  state.workersActiveTab = "code";
  state.workersActiveDetail = null;
  state.workersCreateName = "";
  state.workersScriptDraft = null;
  state.workersScript = "";
  state.workersLoadingDetail = false;
  state.workersSaving = false;
  state.workersPendingKey = "";
  state.workersRouteZoneId = "";
  state.workersRoutes = [];
  state.workersRoutesLoading = false;
  state.workersDomainZoneId = "";
  state.workersPreferredZoneId = "";
  state.workersPreferredPattern = "";
  state.workersPreferredHostname = "";
  state.workersBindingFormOpen = false;
  state.workersCronDraft = "";
  state.workersSecretDraftName = "";
  state.workersTailInfo = null;
  state.workersDeleteName = "";
  state.workersDeleteConfirm = "";
}

export function resetDeveloperResourceDetail() {
  state.developerResourceActiveId = "";
  state.developerResourceDetail = null;
  state.developerResourceDetailLoading = false;
  state.developerResourceDetailNotice = "";
  state.developerResourceKvKey = "";
  state.developerResourceKvValue = "";
  state.developerResourceKvDraft = null;
  state.developerResourceTunnelToken = null;
}

export function resetDeveloperResourceModal() {
  state.developerResourceModal = "";
  state.developerResourceDeleteId = "";
  state.developerResourceDeleteName = "";
  state.developerResourceDeleteConfirm = "";
  state.developerResourceSaving = false;
}

export function resetDeveloperResourcesState() {
  state.developerResourceType = "";
  state.developerResourceAccountId = "";
  state.developerResourceAccounts = [];
  state.developerResourceItems = [];
  resetDeveloperResourceDetail();
  state.developerResourceSqlDraft = "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name;";
  state.developerResourceR2Key = "";
  state.developerResourceR2Content = "";
  state.developerResourceLoading = false;
  state.developerResourceLoadedType = "";
  state.developerResourceNotice = "";
  resetDeveloperResourceModal();
  state.workerTemplates = [];
  state.workerTemplateModal = "";
  state.workerTemplateNotice = "";
}

export function resetOperationHistoryState() {
  state.operationHistory = [];
  state.operationHistoryFilters = {
    modules: [],
    statuses: [],
  };
  state.operationHistoryLoading = false;
  state.operationHistoryNotice = "";
  state.operationHistoryModule = "";
  state.operationHistoryStatus = "";
  state.operationHistoryLimit = "80";
}
