import '../support/commands';
import semver from 'semver';
import {vars} from '../support/variables';
import {isTurtlesDevChart, turtlesNamespace, isRancherManagerVersion} from '../support/utils';

Cypress.config();
describe('Post Rancher Upgrade Checks - @upgrade', {tags: ['@upgrade', '@migration']}, () => {
  const rancherVersion = semver.valid(semver.coerce(Cypress.expose('rancher_version')));
  const turtlesChartVersion = isTurtlesDevChart? Cypress.expose('turtles_chart_dev_version'): vars.turtlesChartVersion

  before(() => {
    if (isRancherManagerVersion('>=2.16')) {
      // Check and close the dialog
      cy.login();
      cy.getBySel('release-welcome-version').should('be.visible');
      cy.getBySel('release-welcome-close').click();
      cy.wait(2000);
    }
  })

  beforeEach(() => {
    cy.login();
    cy.burgerMenuOperate('open');
  });

  qase(510, it('Check the local cluster status is active post-upgrade', {retries: 1}, ()=>{
    // Check local cluster is Active
    cy.searchCluster(vars.localCluster);
    cy.contains(new RegExp('Active.*' + vars.localCluster), {timeout: vars.shortTimeout});
  })
  );

  qase(511, it('Check upgraded Rancher & Turtles Apps', {retries: 1}, () => {
    cy.checkAppDeployed('rancher', vars.cattleSystemNS, rancherVersion);
    cy.checkAppDeployed('rancher-turtles', turtlesNamespace, turtlesChartVersion);
  })
  );
});
