import '../support/commands';
import {isRancherManagerVersion, turtlesNamespace} from "../support/utils";
import {setUseCAAPFFeatureGate} from "../support/commands";
import {vars} from '../support/variables';

Cypress.config();
describe('Pre Rancher Upgrade Setup - @upgrade', {tags: '@upgrade'}, () => {

  beforeEach(() => {
    cy.login();
    cy.burgerMenuOperate('open');
  });

  if (isRancherManagerVersion('2.13')) {
    qase(509, it("Enable use-caapf feature gate before Rancher upgrade", () => {
      // At this point the feature does not really exist for 2.13, but it should be set before upgrading Rancher Turtles via Rancher Manager upgrade,
      // which is also one of the reasons why we do not wait for it to take effect
      setUseCAAPFFeatureGate(true, false)
    })
    );
  }

  if (isRancherManagerVersion('2.15')) {
    it("Remove the CAAPF provider and patch calico-cni", () => {
      const providerSelectionFunction = (text: any) => {
        // @ts-ignore
        text.providers.addonFleet.enabled = false;
      }
      cy.checkChart(vars.localCluster, vars.chartUpdateOperation, vars.turtlesProvidersChartName, turtlesNamespace, {
        version: vars.turtlesProvidersChartVersion,
        modifyYAMLOperation: providerSelectionFunction
      });

      cy.kubectlExecute([`kubectl patch helmops.fleet.cattle.io calico-cni -n ${vars.capiClustersNS} --type merge -p '{"spec":{"helm":{"force":true}}}'`])
    })
  }
});
