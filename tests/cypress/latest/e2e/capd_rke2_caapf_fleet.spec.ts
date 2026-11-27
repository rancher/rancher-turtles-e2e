/*
Copyright © 2022 - 2026 SUSE LLC
Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at
    http://www.apache.org/licenses/LICENSE-2.0
Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

import '../support/commands';
import * as cypressLib from '@rancher-ecp-qa/cypress-library';
import {isCAAPFSupported, skipClusterDeletion, isAPIv1beta1} from '../support/utils';
import {capdResourcesCleanup, capiClusterDeletion, importedRancherv3ClusterDeletion} from "../support/cleanup_support";
import {vars} from '../support/variables';

Cypress.config();
describe('[2.13, 2.14, 2.15] Import CAPD RKE2 (Default CNI) Cluster using Fleet', {tags: ['@short', '@capdr']}, () => {
  let clusterName: string
  const timeout = vars.shortTimeout
  const classNamePrefix = 'docker-rke2'
  const path = isAPIv1beta1 ? '/tests/assets/rancher-turtles-fleet-example/capd/rke2/clusters-v1beta1' : '/tests/assets/rancher-turtles-fleet-example/capd/rke2/clusters-v1beta2'
  const classesPath = 'examples/clusterclasses/docker/rke2'
  const clustersRepoName = 'docker-rke2-clusters'
  const clusterClassRepoName = "docker-rke2-clusterclass"

  before(function () {
    if (!isCAAPFSupported) {
      // This test is only meant for 2.13, 2.14 or 2.15
      return cy.task('suiteLog', 'Test is only supported on 2.13, 2.14 or 2.15 skipping...').then(() => {
        this.skip();
      })
    }
  })

  beforeEach(function () {
    cy.login();
    cy.burgerMenuOperate('open');
  });

  context('[SETUP]', () => {
    qase(738, it('Setup the namespace for importing', () => {
      cy.namespaceAutoImport('Disable');
    })
    );

    qase(739, it('Create Docker Auth Secret', () => {
      // Prevention for Docker.io rate limiting
      cy.createDockerAuthSecret();
    })
    );

    qase(740, it('Add CAPD RKE2 ClusterClass Fleet Repo', () => {
      cy.addFleetGitRepo(clusterClassRepoName, vars.turtlesRepoUrl, vars.classBranch, classesPath, vars.capiClassesNS)
      // Go to CAPI > ClusterClass to ensure the clusterclass is created
      cy.checkCAPIClusterClass(classNamePrefix);
    })
    );
  })

  context('[CLUSTER-IMPORT]', () => {
    qase(741, it('Add CAPD cluster fleet repo and get cluster name', () => {
      cypressLib.checkNavIcon('cluster-management').should('exist');
      cy.addFleetGitRepo(clustersRepoName, vars.repoUrl, vars.rancherTurtlesE2EBranch, path);

      // Check CAPI cluster using its name prefix i.e. className
      cy.checkCAPICluster(classNamePrefix);
      // Get the cluster name by its prefix and use it across the test
      cy.getBySel('sortable-cell-0-1').then(($cell) => {
        clusterName = $cell.text();
        cy.task('suiteLog',`CAPI Cluster Name: ${clusterName}`);
      });
    })
    );

    qase(742, it('Auto import child CAPD cluster', () => {
      // Go to Cluster Management > CAPI > Clusters and check if the cluster has provisioned
      cy.checkCAPIClusterProvisioned(clusterName, timeout);

      // Check child cluster is created and auto-imported
      // This is checked by ensuring the cluster is available in navigation menu
      cy.goToHome();
      cy.contains(clusterName).should('exist');

      // Check cluster is Active
      cy.searchCluster(clusterName);
      cy.contains(new RegExp('Active.*' + clusterName), {timeout: timeout});

      // Go to Cluster Management > CAPI > Clusters and check if the cluster has provisioned
      // Ensuring cluster is provisioned also ensures all the Cluster Management > Advanced > Machines for the given cluster are Active.
      cy.checkCAPIClusterActive(clusterName, timeout);
    })
    );
  })

  context('[CLUSTER-OPERATIONS]', () => {
    qase(744, it('Install App on imported cluster', {retries: 1}, () => {
      cy.checkChart(clusterName, 'Install', 'Logging', 'cattle-logging-system');
    })
    );

    qase(791, it('Check the fleet-addon annotation and finalizer is not set on clusters', () => {
      // Check the externally-managed annotation is not set on Rancher management cluster
      cy.checkExternalFleetAnnotation(clusterName, false);

      // Check the finalizer is not set on CAPI cluster
      cy.viewCAPIClusterYAML(clusterName);
      cy.checkYAMLText('fleet.addons.cluster.x-k8s.io', false);
    })
    );

    qase(792, it('Check if cluster is registered in Fleet only once', () => {
      cypressLib.accesMenu('Continuous Delivery');
      cy.contains('Dashboard').should('be.visible');
      cypressLib.accesMenu('Clusters');
      cy.fleetNamespaceToggle(vars.fleetDefaultNS);
      // Verify the cluster is registered and Active
      const rowNumber = 0
      cy.verifyTableRow(rowNumber, 'Active', clusterName);
      // Make sure there is only one registered cluster in fleet (there should be one table row)
      cy.get('table.sortable-table').find(`tbody tr[data-testid="sortable-table-${rowNumber}-row"]`).should('have.length', 1);
    })
    );

    qase(743, it('Check RKE2 Default CNI', () => {
      cy.exploreCluster(clusterName);
      cy.accesMenuSelection(['Workloads', 'Pods']);
      cy.setNamespace('All Namespaces', 'all_user');
      cy.wait(2000);
      // Filter out cni pods by image name
      cy.typeInFilter('calico');
      cy.waitForAllRowsInState('Running', timeout);
    })
    );
  })

  context('[TEARDOWN]', () => {
    if (skipClusterDeletion) {
      qase(745, it('Remove imported CAPD cluster from Rancher Manager', () => {
        // Delete the imported cluster
        // Ensure that the provisioned CAPI cluster still exists
        importedRancherv3ClusterDeletion(clusterName);
      })
      );

      qase(746, it('Delete the CAPD cluster', () => {
        // Remove CAPI Resources related to the cluster
        capiClusterDeletion(clusterName, timeout, clustersRepoName, true);
      })
      );

      qase(747, it('Delete the ClusterClass fleet repo', () => {
        // Remove the clusterclass repo
        cy.removeFleetGitRepo(clusterClassRepoName);
        // Cleanup other resources
        capdResourcesCleanup();
      })
      );
    }
  })
});
