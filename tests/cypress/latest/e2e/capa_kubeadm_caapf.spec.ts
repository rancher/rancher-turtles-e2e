import '../support/commands';
import {getClusterName, isAPIv1beta1, isRancherManagerVersion, skipClusterDeletion, isCAAPFSupported} from '../support/utils';
import {capaResourcesCleanup, capiClusterDeletion, importedRancherv3ClusterDeletion} from "../support/cleanup_support";
import {vars} from '../support/variables';

Cypress.config();
describe('Import CAPA Kubeadm Cluster (Caapf)', {tags: ['@full', '@capak']}, () => {
  const timeout = vars.fullTimeout
  const classNamePrefix = 'aws-kubeadm'
  const clusterName = getClusterName(classNamePrefix)
  const classesPath = 'examples/clusterclasses/aws/kubeadm'
  const clusterClassRepoName = 'aws-kb-clusterclass'
  const clusterFileName = isAPIv1beta1 ? './fixtures/aws/capa-kubeadm-cluster-v1beta1-caapf.yaml' : './fixtures/aws/capa-kubeadm-cluster-caapf.yaml'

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
    qase(314, it('Setup the namespace for importing', () => {
      cy.namespaceAutoImport('Disable');
    })
    );

    qase(342, it('Create AWS CAPIProvider & AWSClusterStaticIdentity', () => {
      if (isRancherManagerVersion('<2.13')) {
        cy.checkCAPIProvider(providerName);
      }
      cy.createAWSClusterStaticIdentity(accessKey, secretKey);
    })
    );

    qase(391,
      it('Add CAPA Kubeadm ClusterClass Fleet Repo and check Applications', () => {
        cy.addFleetGitRepo(clusterClassRepoName, vars.turtlesRepoUrl, vars.classBranch, classesPath, vars.capiClassesNS)
        // Go to CAPI > ClusterClass to ensure the clusterclass is created
        cy.checkCAPIClusterClass(classNamePrefix);

        // Navigate to `local` cluster, More Resources > Fleet > HelmOps and ensure the charts are present.
        cy.checkFleetHelmOps(['aws-ccm', 'aws-csi-driver', 'calico-cni-aws']);
      })
    );
  })

  context('[CLUSTER-IMPORT]', () => {
    qase(392,
      it('Import CAPA Kubeadm cluster using YAML', () => {
        cy.readFile(clusterFileName).then((data) => {
          data = data.replace(/replace_cluster_name/g, clusterName)
          data = data.replace(/replace_k8sVersion/g, vars.kubeadmVersion)
          data = data.replace(/replace_amiID/g, vars.amiID)
          cy.importYAML(data, vars.capiClustersNS)
        });
        // Check CAPI cluster using its name
        cy.checkCAPICluster(clusterName);
      })
    );

    qase(413,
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
    qase(393,
      it('Install App on imported cluster', {retries: 1}, () => {
        cy.checkChart(clusterName, 'Install', 'Logging', 'cattle-logging-system');
      })
    );

    qase(315, it("Scale up imported CAPA cluster by patching cluster yaml", () => {
      cy.readFile(clusterFileName).then((data) => {
        data = data.replace(/replicas: 2/g, 'replicas: 3')

        // workaround; these values need to be re-replaced before applying the scaling changes
        data = data.replace(/replace_cluster_name/g, clusterName)
        data = data.replace(/replace_k8sVersion/g, vars.kubeadmVersion)
        data = data.replace(/replace_amiID/g, vars.amiID)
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

    qase(770, it('Check for any errors in Turtles logs', () => {
      // Check for any errors
      cy.filterPodErrorLogs('rancher-turtles-controller-manager');
    })
    );
  })

  context('[TEARDOWN]', () => {
    if (skipClusterDeletion) {
      qase(361, it('Remove imported CAPA cluster from Rancher Manager', () => {
        // Delete the imported cluster
        // Ensure that the provisioned CAPI cluster still exists
        importedRancherv3ClusterDeletion(clusterName);
      })
      );

      qase(394,
        it('Delete the CAPA cluster', () => {
          // Remove CAPI Resources related to the cluster
          capiClusterDeletion(clusterName, timeout);
        })
      );

      qase(395,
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
