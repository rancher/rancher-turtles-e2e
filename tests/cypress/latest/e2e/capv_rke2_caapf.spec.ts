import '../support/commands';
import * as cypressLib from '@rancher-ecp-qa/cypress-library';
import {isAPIv1beta1, isRancherManagerVersion, skipClusterDeletion, isCAAPFSupported} from '../support/utils';
import {capiClusterDeletion, capvResourcesCleanup, importedRancherv3ClusterDeletion} from "../support/cleanup_support";
import {vars} from '../support/variables';

Cypress.config();
describe('Import CAPV RKE2 Cluster (Caapf)', {tags: ['@vsphere', '@capvr']}, () => {
  const timeout = vars.fullTimeout
  const clusterRepoName = 'clusters-capv-rke2-caapf'
  const classRepoName = 'vsphere-rke2-clusterclass-caapf'
  const className = 'vsphere-rke2-example'
  const clusterName = 'turtles-qa-capv-rke2-example'
  const path = isAPIv1beta1 ? '/tests/assets/rancher-turtles-fleet-example/capv/rke2/clusters-v1beta1-caapf' : '/tests/assets/rancher-turtles-fleet-example/capv/rke2/clusters-caapf'
  const classesPath = 'examples/clusterclasses/vsphere/rke2'
  const vsphere_secrets_json_base64 = Cypress.expose("vsphere_secrets_json_base64")
  const providerName = 'vsphere'

  // Decode the base64 encoded secrets and make json object
  const vsphere_secrets_json = JSON.parse(Buffer.from(vsphere_secrets_json_base64, 'base64').toString('utf-8'))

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
    qase(273, it('Setup the namespace for importing', () => {
      cy.namespaceAutoImport('Disable');
    })
    );

    qase(274, it('Create values.yaml Secret', () => {
      let encodedData = ''
      cy.readFile('./fixtures/vsphere/capv-helm-values.yaml').then((data) => {
        // Deploy HA cluster with 3 control plane and 3 worker nodes, instead of default 1+1
        data = data.replace(/control_plane_machine_count: 1/g, "control_plane_machine_count: 3")
        data = data.replace(/worker_machine_count: 1/g, "worker_machine_count: 3")
        data = data.replace(/replace_vsphere_server/g, JSON.stringify(vsphere_secrets_json.vsphere_server))
        data = data.replace(/replace_vsphere_username/g, JSON.stringify(vsphere_secrets_json.vsphere_username))
        data = data.replace(/replace_vsphere_password/g, JSON.stringify(vsphere_secrets_json.vsphere_password))
        data = data.replace(/replace_vsphere_datacenter/g, JSON.stringify(vsphere_secrets_json.vsphere_datacenter))
        data = data.replace(/replace_vsphere_datastore/g, JSON.stringify(vsphere_secrets_json.vsphere_datastore))
        data = data.replace(/replace_vsphere_network/g, JSON.stringify(vsphere_secrets_json.vsphere_network))
        data = data.replace(/replace_vsphere_resource_pool/g, JSON.stringify(vsphere_secrets_json.vsphere_resource_pool))
        data = data.replace(/replace_vsphere_folder/g, JSON.stringify(vsphere_secrets_json.vsphere_folder))
        data = data.replace(/replace_vsphere_rke2_template/g, JSON.stringify(vsphere_secrets_json.vsphere_rke2_template))
        data = data.replace(/replace_vsphere_kubeadm_template/g, JSON.stringify(vsphere_secrets_json.vsphere_kubeadm_template))
        data = data.replace(/replace_vsphere_kubeadm_caapf_template/g, JSON.stringify(vsphere_secrets_json.vsphere_kubeadm_caapf_template))
        data = data.replace(/replace_vsphere_ssh_authorized_key/g, JSON.stringify(vsphere_secrets_json.vsphere_ssh_authorized_key))
        data = data.replace(/replace_vsphere_tls_thumbprint/g, JSON.stringify(vsphere_secrets_json.vsphere_tls_thumbprint))
        // This is not mandatory field, usable for SLE only
        if (vsphere_secrets_json.cluster_product_key) {
          const productKeyValue = vsphere_secrets_json.cluster_product_key
          data = data.replace(/product_key:.*/, `product_key: "${productKeyValue}"`);
        }
        // Placeholder 'replace_cluster_control_plane_endpoint_ip' is already replaced at workflow level
        // Anyway it might be helpful for local runs when capv-helm-values.yaml is not modified by the workflow
        if (data.includes('replace_cluster_control_plane_endpoint_ip')) {
          data = data.replace(/replace_cluster_control_plane_endpoint_ip/g, JSON.stringify(vsphere_secrets_json.cluster_control_plane_endpoint_ip))
        }
        encodedData = Buffer.from(data).toString('base64')
      })

      cy.readFile('./fixtures/vsphere/capv-helm-values-secret.yaml').then((data) => {
        data = data.replace(/replace_values/g, encodedData)
        cy.importYAML(data)
      });
    })
    );

    qase(275, it('Create VSphere CAPIProvider & VSphereClusterIdentity', () => {
      if (isRancherManagerVersion('<2.13')) {
        cy.removeCAPIResource('Providers', providerName);
        cy.createCAPIProvider(providerName);
      }

      const vsphere_username = JSON.stringify(vsphere_secrets_json.vsphere_username).replace(/\"/g, "")
      const vsphere_password = JSON.stringify(vsphere_secrets_json.vsphere_password).replace(/\"/g, "")
      cy.createVSphereClusterIdentity(vsphere_username, vsphere_password)
    })
    );

    qase(276, it('Create Docker Auth Secret', () => {
      // Prevention for Docker.io rate limiting
      cy.readFile('./fixtures/vsphere/capv-docker-auth-token-secret.yaml').then((data) => {
        const dockerAuthPasswordBase64 = Buffer.from(vsphere_secrets_json.cluster_docker_auth_password).toString('base64')
        const dockerAuthUsernameBase64 = Buffer.from(vsphere_secrets_json.cluster_docker_auth_username).toString('base64')
        data = data.replace(/replace_cluster_docker_auth_username/, dockerAuthUsernameBase64)
        data = data.replace(/replace_cluster_docker_auth_password/, dockerAuthPasswordBase64)
        cy.importYAML(data, vars.capiClustersNS)
      })
    })
    );

    qase(277, it('Add CAPV RKE2 ClusterClass Fleet Repo and check Applications', () => {
      cy.addFleetGitRepo(classRepoName, vars.turtlesRepoUrl, vars.classBranch, classesPath, vars.capiClassesNS)
      // Go to CAPI > ClusterClass to ensure the clusterclass is created
      cy.checkCAPIClusterClass(className);

      // Navigate to `local` cluster, More Resources > Fleet > HelmOps and ensure the charts are present.
      cy.checkFleetHelmOps(['vsphere-ccm']);
    })
    );
  })

  context('[CLUSTER-IMPORT]', () => {
    qase(278, it('Add CAPV clusters fleet repo', () => {
      cypressLib.checkNavIcon('cluster-management')
        .should('exist');

      // Add CAPV fleet repository
      cy.addFleetGitRepo(clusterRepoName, vars.repoUrl, vars.rancherTurtlesE2EBranch, path);

      // Check CAPI cluster using its name
      cy.checkCAPICluster(clusterName);
    })
    );

    qase(279, it('Auto import child CAPV cluster', () => {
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

      // Block until all 6 nodes are Active - this is important for kube-vip leader election test
      cy.verifyResourceCount(clusterName, ['Nodes'], clusterName, '', 6); // '' means no namespace
      cy.waitForAllRowsInState('Active', 300000);
    })
    );
  })

  context('[CLUSTER-OPERATIONS]', () => {
    qase(131, it('Validate kube-vip leader election ability across CPs', () => {
        function getActiveKubeVipLeaderNode() {
          cy.exploreCluster(clusterName);
          cy.accesMenuSelection(['More Resources', 'Coordination', 'Leases']);
          cy.setNamespace('All Namespaces', 'all_user');
          // Filter out kube-vip lease resource
          cy.typeInFilter('plndr-cp-lock');
          // Ensure the kube-vip lease is present
          cy.getBySel('sortable-cell-0-1').should('exist');

          // Leases table in 2.12 showing extra namespace column
          const holderSelector = isRancherManagerVersion('>=2.12') ? 'sortable-cell-0-3' : 'sortable-cell-0-2';
          return cy.getBySel(holderSelector).invoke('text');
        }

        // Initial count of kube-vip pods should be 3 (one for each control plane node)
        cy.verifyResourceCount(clusterName, ['Workloads', 'Pods'], 'kube-vip', 'kube-system', 3);
        cy.waitForAllRowsInState('Running', 300000);

        // Get initial kube-vip leader node name and store it as an alias
        getActiveKubeVipLeaderNode().then((leader) => {
          cy.wrap(leader).as('initialLeader');
        });

        // Modify the helper job resource to use the initial leader name
        cy.get('@initialLeader').then((leader) => {
          cy.readFile('fixtures/vsphere/capv-kube-vip-static-pod-toggle-job.yaml').then((data) => {
            data = data.replace(/nodeName:.*/, `nodeName: ${leader}`);
            cy.writeFile('fixtures/vsphere/capv-kube-vip-static-pod-toggle-job.yaml', data);
          });
        });

        // Trigger the job to disable kube-vip static pod on initial leader node
        // Leader role of kube-vip should be taken over by another node immediately
        cy.importYAML('fixtures/vsphere/capv-kube-vip-static-pod-toggle-job.yaml', 'kube-system', clusterName);

        // Wait for the job to complete
        // TODO: poll https://kubevip_address:6443 until 401 is returned
        cy.wait(10000);

        // Count of kube-vip pods should be one less than initial count
        cy.verifyResourceCount(clusterName, ['Workloads', 'Pods'], 'kube-vip', 'kube-system', 2);
        cy.waitForAllRowsInState('Running', 300000);

        // Get enforced kube-vip leader node name and store it as an alias
        getActiveKubeVipLeaderNode().then((leader) => {
          cy.wrap(leader).as('enforcedLeader');
        });

        // Ensure the enforced leader node name is different from the initial one
        cy.get('@initialLeader').then((initial) => {
          cy.get('@enforcedLeader').then((enforced) => {
            expect(initial).not.to.eq(enforced);
          });
        });

        // Trigger the same job once again to restore the kube-vip static pod on initial leader node
        cy.importYAML('fixtures/vsphere/capv-kube-vip-static-pod-toggle-job.yaml', 'kube-system', clusterName);

        // Count of kube-vip pods should be back on initial value (one for each control plane node)
        cy.verifyResourceCount(clusterName, ['Workloads', 'Pods'], 'kube-vip', 'kube-system', 3);
        cy.waitForAllRowsInState('Running', 300000);
      })
    );

    qase(280, it('Install App on imported cluster', {retries: 1}, () => {
      cy.checkChart(clusterName, 'Install', 'Logging', 'cattle-logging-system');
    })
    );

    qase(765, xit('Check for any errors in Turtles logs', () => {
      // Check for any errors
      cy.filterPodErrorLogs('rancher-turtles-controller-manager');
    })
    );
  })

  context('[TEARDOWN]', () => {
    if (skipClusterDeletion) {
      qase(358, it('Remove imported CAPV cluster from Rancher Manager', () => {
        // Delete the imported cluster
        // Ensure that the provisioned CAPI cluster still exists
        importedRancherv3ClusterDeletion(clusterName);
      })
      );

      qase(282, it('Delete the CAPV cluster', () => {
        // Remove CAPI Resources related to the cluster
        capiClusterDeletion(clusterName, timeout, clusterRepoName);
      })
      );

      qase(283, it('Delete the ClusterClass fleet repo and other resources', () => {
        // Remove the clusterclass repo
        cy.removeFleetGitRepo(classRepoName);
        // Cleanup other resources
        capvResourcesCleanup('rke2')
      })
      );
    }
  })
});
