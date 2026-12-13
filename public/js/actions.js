import { createAnalyticsActions } from "./actions/analytics-actions.js";
import { createAboutActions } from "./actions/about-actions.js";
import { createAutomationActions } from "./actions/automation-actions.js";
import { createDeveloperResourcesActions } from "./actions/developer-resources-actions.js";
import { createDnsActions } from "./actions/dns-actions.js";
import { createDomainActions } from "./actions/domain-actions.js";
import { createNameserverActions } from "./actions/nameserver-actions.js";
import { createSaasActions } from "./actions/saas-actions.js";
import { createFreeDomainsActions } from "./actions/free-domains-actions.js";
import { createHistoryActions } from "./actions/history-actions.js";
import { createNoticeActions } from "./actions/notice-actions.js";
import { createSessionActions } from "./actions/session-actions.js";
import { createSpeedActions } from "./actions/speed-actions.js";
import { createWorkersActions } from "./actions/workers-actions.js";
import { createZoneSettingsActions } from "./actions/zone-settings-actions.js";
import { backToDomains, routeToZoneSection, updateRoute } from "./router.js";
import { state } from "./state.js";

export function createActions({ renderApp }) {
  const noticeActions = createNoticeActions({ renderApp });
  const aboutActions = createAboutActions({ renderApp });
  const analyticsActions = createAnalyticsActions({ renderApp });
  const automationActions = createAutomationActions({ renderApp });
  const developerResourcesActions = createDeveloperResourcesActions({ renderApp });
  const dnsActions = createDnsActions({ renderApp });
  const nameserverActions = createNameserverActions({ renderApp });
  const saasActions = createSaasActions({ renderApp });
  const freeDomainsActions = createFreeDomainsActions({ renderApp });
  const historyActions = createHistoryActions({ renderApp });
  const speedActions = createSpeedActions({ renderApp });
  const workersActions = createWorkersActions({ renderApp });
  const zoneSettingsActions = createZoneSettingsActions({ renderApp });

  async function loadActiveZoneData() {
    if (state.zoneSection === "analytics") {
      await analyticsActions.loadZoneAnalytics();
      return;
    }

    if (state.zoneSection === "dns") {
      await dnsActions.loadDnsRecords();
      return;
    }

    if (state.zoneSection === "cache") {
      await zoneSettingsActions.loadCacheSettings();
      return;
    }

    if (state.zoneSection === "ssl") {
      await zoneSettingsActions.loadSslSettings();
      return;
    }

    if (state.zoneSection === "firewall") {
      await zoneSettingsActions.loadFirewallRules();
      return;
    }

    if (state.zoneSection === "rules") {
      await zoneSettingsActions.loadPageRules();
      return;
    }

    if (state.zoneSection === "certificates") {
      await zoneSettingsActions.loadCertificates();
    }
  }

  const domainActions = createDomainActions({
    loadZoneSectionData: loadActiveZoneData,
    renderApp,
    showNotice: noticeActions.showNotice,
    onZoneCreated: nameserverActions.openNameservers,
  });
  const sessionActions = createSessionActions({
    loadZones: domainActions.loadZones,
    renderApp,
  });

  async function handleRouteChange() {
    updateRoute();

    if (state.view === "zone") {
      await loadActiveZoneData();
    }

    renderApp();

    await automationActions.ensureAutomationLoaded();
    await developerResourcesActions.ensureDeveloperResourcesLoaded();
    await historyActions.ensureOperationHistoryLoaded();
    await workersActions.ensureWorkersLoaded();
    await saasActions.ensureSaasLoaded();
    await freeDomainsActions.ensureFreeDomainsLoaded();
    await aboutActions.loadAbout();
  }

  async function refreshZoneSettings() {
    await loadActiveZoneData();
  }

  async function openMainSection(section) {
    domainActions.openMainSection(section);
    await automationActions.ensureAutomationLoaded();
    await developerResourcesActions.ensureDeveloperResourcesLoaded();
    await historyActions.ensureOperationHistoryLoaded();
    await workersActions.ensureWorkersLoaded();
    await saasActions.ensureSaasLoaded();
    await freeDomainsActions.ensureFreeDomainsLoaded();
    await aboutActions.loadAbout();
  }

  async function useProviderDomainForSaas(domain) {
    if (state.mainSection !== "free" || !state.freeDomains.domains.some((item) => item.name === domain)) return;
    domainActions.openMainSection("saas");
    state.saas.hostnameDraft = domain;
    renderApp();
    await saasActions.ensureSaasLoaded();
  }

  return {
    ...aboutActions,
    ...analyticsActions,
    ...automationActions,
    ...developerResourcesActions,
    ...domainActions,
    ...dnsActions,
    ...nameserverActions,
    ...saasActions,
    ...freeDomainsActions,
    ...historyActions,
    ...sessionActions,
    ...speedActions,
    ...workersActions,
    ...zoneSettingsActions,
    backToDomains,
    handleRouteChange,
    openMainSection,
    openZoneSection: routeToZoneSection,
    refreshZoneSettings,
    useProviderDomainForSaas,
  };
}
