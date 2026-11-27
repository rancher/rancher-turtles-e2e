import '../support/commands';
import {getClusterName, isAPIv1beta1, isRancherManagerVersion, skipClusterDeletion, isCAAPFSupported} from '../support/utils';
import {capaResourcesCleanup, capiClusterDeletion, importedRancherv3ClusterDeletion} from "../support/cleanup_support";
import {vars} from '../support/variables';

Cypress.config();
describe('Import CAPA EKS Cluster (Caapf)', {tags: ['@full', '@capaeks']}, () => {
  let appVersion: string;
  const timeout = vars.fullTimeout
  const classNamePrefix = 'aws-eks'
  const clusterName = getClusterName(classNamePrefix)
  const classesPath = 'examples/clusterclasses/aws/eks'
  const clusterClassRepoName = 'aws-eks-clusterclass'
  const clusterFileName = isAPIv1beta1 ? './fixtures/aws/capa-eks-cluster-v1beta1.yaml' : './fixtures/aws/capa-eks-cluster.yaml'

  const providerName = 'aws'
  const accessKey = Cypress.expose('aws_access_key')
  const secretKey = Cypress.expose('aws_secret_key')

  before(function () {
    if (!isCAAPFSupported) {
      return cy.task('suiteLog', "Test uses CAAPFManagedFleet which is unsupported on Rancher Version >=2.16; skipping...").then(() => {
        this.skip();
      })
    }
  })

  beforeEach(() => {
    cy.login();
    cy.burgerMenuOperate('open');
  });

  context('[SETUP]', () => {
    qase(317, it('Setup the namespace for importing', () => {
      cy.namespaceAutoImport('Disable');
    })
    );

    qase(343, it('Create AWS CAPIProvider & AWSClusterStaticIdentity', () => {
      if (isRancherManagerVersion('<2.13')) {
        cy.checkCAPIProvider(providerName);
      }
      cy.createAWSClusterStaticIdentity(accessKey, secretKey);
    })
    );

    qase(129,
      it('Add CAPA EKS ClusterClass Fleet Repo', () => {
        cy.addFleetGitRepo(clusterClassRepoName, vars.turtlesRepoUrl, vars.classBranch, classesPath, vars.capiClassesNS)
        // Go to CAPI > ClusterClass to ensure the clusterclass is created
        cy.checkCAPIClusterClass(classNamePrefix);
      })
    );
  })

  context('[CLUSTER-IMPORT]', () => {
    qase(124,
      it('Import CAPA EKS cluster using YAML', () => {
        cy.readFile(clusterFileName).then((data) => {
          data = data.replace(/replace_cluster_name/g, clusterName)
          data = data.replace(/replace_eksVersion/g, vars.eksVersion)
          cy.importYAML(data, vars.capiClustersNS)
        });
        // Check CAPI cluster using its name
        cy.checkCAPICluster(clusterName);
      })
    );

    qase(125,
      it('Auto import child CAPA cluster', () => {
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
    qase(126,
      it('Install App on imported cluster', {retries: 1}, () => {
        if (isAPIv1beta1) {
          appVersion = '108.0'
        } else {
          appVersion = ''
        }
        // Chart version 109.0.0 (Rancher 2.14) requires k8s version >=1.33
        // Ref: https://github.com/rancher/turtles/issues/2247
        cy.checkChart(clusterName, 'Install', 'Logging', 'cattle-logging-system', {version: appVersion});
      })
    );

    qase(318, it("Scale up imported CAPA cluster by patching cluster yaml", () => {
      cy.readFile(clusterFileName).then((data) => {
        data = data.replace(/replicas: 2/g, 'replicas: 3')

        // workaround; these values need to be re-replaced before applying the scaling changes
        data = data.replace(/replace_cluster_name/g, clusterName)
        data = data.replace(/replace_eksVersion/g, vars.eksVersion)
        cy.importYAML(data, vars.capiClustersNS)
      })

      // Check CAPI cluster status
      cy.checkCAPIMenu();
      cy.contains('Machine Deployments').click();
      cy.typeInFilter(clusterName);
      cy.get('.content > .count', {timeout: timeout}).should('have.text', '3');
      cy.checkCAPIClusterActive(clusterName);
    })
    );

    qase(771, it('Check for any errors in Turtles logs', () => {
      // Check for any errors
      cy.filterPodErrorLogs('rancher-turtles-controller-manager');
    })
    );
  })

  context('[TEARDOWN]', () => {
    if (skipClusterDeletion) {
      qase(362, it('Remove imported CAPA cluster from Rancher Manager', () => {
        // Delete the imported cluster
        // Ensure that the provisioned CAPI cluster still exists
        importedRancherv3ClusterDeletion(clusterName);
      })
      );

      qase(127,
        it('Delete the CAPA cluster', () => {
          // Remove CAPI Resources related to the cluster
          capiClusterDeletion(clusterName, timeout);
        })
      );

      qase(128,
        it('Delete the ClusterClass fleet repo and other resources', () => {
          // Remove the clusterclass repo
          cy.removeFleetGitRepo(clusterClassRepoName);
          // Cleanup other resources
          capaResourcesCleanup();
        })
      );
    }
  })
});
