import '../support/commands';

import {getClusterName, isRancherManagerVersion, skipClusterDeletion, isCAAPFSupported} from '../support/utils';
import {capiClusterDeletion, importedRancherv3ClusterDeletion} from "../support/cleanup_support";
import {vars} from '../support/variables';


Cypress.config();
describe('Import CAPG GKE Cluster (Caapf)', {tags: ['@full', '@capgke']}, () => {
  const timeout = vars.fullTimeout * 2
  const classNamePrefix = 'gcp-gke'
  const clusterName = getClusterName(classNamePrefix)
  const classesPath = 'examples/clusterclasses/gcp/gke'
  const clusterClassRepoName = 'gcp-gke-example'
  const clusterFileName = './fixtures/gcp/capg-gke-cluster.yaml'
  const gcpProject = Cypress.expose('gcp_project')

  before(function () {
    if (!isCAAPFSupported) {
      return cy.task('suiteLog', "Test uses CAAPFManagedFleet which is unsupported on Rancher Version >=2.16; skipping...").then(() => {
        this.skip();
      })
    }
  })

  beforeEach(function () {
    if (isRancherManagerVersion('<2.14')) {
      // This test will only work in CAPG 1.11, i.e. Rancher >= 2.14, Turtles >= 0.26
      this.skip();
    }
    cy.login();
    cy.burgerMenuOperate('open');
  });

  context('[SETUP]', () => {
    qase(396,
      it('Setup the namespace for importing', () => {
        cy.namespaceAutoImport('Disable');
      })
    );

    qase(397,
      it('Add CAPG GKE ClusterClass Fleet Repo', () => {
        cy.addFleetGitRepo(clusterClassRepoName, vars.turtlesRepoUrl, vars.classBranch, classesPath, vars.capiClassesNS)
        // Go to CAPI > ClusterClass to ensure the clusterclass is created
        cy.checkCAPIClusterClass(classNamePrefix);
      })
    );
  })

  context('[CLUSTER-IMPORT]', () => {
    qase(398,
      it('Import CAPG GKE cluster using YAML', () => {
        cy.readFile(clusterFileName).then((data) => {
          data = data.replace(/replace_cluster_name/g, clusterName)
          data = data.replace(/replace_k8sVersion/g, vars.gkeVersion)
          data = data.replace(/replace_gcp_project/g, gcpProject)
          cy.importYAML(data, vars.capiClustersNS)
        });
        // Check CAPI cluster using its name
        cy.checkCAPICluster(clusterName);
      })
    );

    qase(399,
      it('Auto import child CAPG cluster', () => {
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
        cy.checkCAPIClusterActive(clusterName, timeout, true);
      })
    );
  })

  context('[CLUSTER-OPERATIONS]', () => {
    qase(400,
      it('Install App on imported cluster', {retries: 1}, () => {
      // Install Chart
      // We install Logging chart instead of Monitoring, since this is relatively lightweight.
      cy.checkChart(clusterName, 'Install', 'Logging', 'cattle-logging-system');
      })
    );

    qase(772, it('Check for any errors in Turtles logs', () => {
      // Check for any errors
      cy.filterPodErrorLogs('rancher-turtles-controller-manager');
    })
    );
  })

  context('[TEARDOWN]', () => {
    if (skipClusterDeletion) {
      qase(414,
        it('Remove imported CAPG cluster from Rancher Manager',() => {
        // Delete the imported cluster
        // Ensure that the provisioned CAPI cluster still exists
        importedRancherv3ClusterDeletion(clusterName);
      })
      );

      qase(401,
        it('Delete the CAPG cluster', () => {
          // Remove CAPI Resources related to the cluster
          capiClusterDeletion(clusterName, timeout);
        })
      );

      qase(402,
        it('Delete the ClusterClass fleet repo', () => {
        // Remove the clusterclass repo
        cy.removeFleetGitRepo(clusterClassRepoName);
        })
      );
    }
  })
});
