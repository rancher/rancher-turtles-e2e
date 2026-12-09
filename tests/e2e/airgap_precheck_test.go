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

package e2e_test

import (
	"fmt"
	"regexp"
	"strings"

	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
	"go.yaml.in/yaml/v3"
)

// versions of the components shipped by the Rancher version under test.
type versions struct {
	turtles      string // git tag, e.g. v0.25.0
	turtlesChart string // chart version in OCI format (no '+')
	coreCAPI     string
	fleet        string
	aws          string
	azure        string
	aso          string
	gcp          string
	vsphere      string
	rke2         string
	kubeadm      string
}

// artifact is an OCI repository and the tag expected in it.
type artifact struct {
	repo    string
	version string
}

// expectedArtifacts are the images (and the providers chart) expected on the registry and in rancher-images.txt.
func expectedArtifacts(v versions) []artifact {
	artifacts := []artifact{
		{"rancher/turtles", v.turtles},
		{"rancher/charts/rancher-turtles-providers", v.turtlesChart}, // chart, not an image
		{"rancher/cluster-api-controller", v.coreCAPI},
		{"rancher/cluster-api-aws-controller", v.aws},
		{"rancher/cluster-api-azure-controller", v.azure},
		{"rancher/cluster-api-gcp-controller", v.gcp},
		{"rancher/cluster-api-vsphere-controller", v.vsphere},
		{"rancher/cluster-api-provider-rke2-bootstrap", v.rke2},
		{"rancher/cluster-api-provider-rke2-controlplane", v.rke2},
		{"rancher/kubeadm-bootstrap-controller", v.kubeadm},
		{"rancher/kubeadm-control-plane-controller", v.kubeadm},
		{"rancher/azureserviceoperator", v.aso},
	}

	if isRancherManagerVersion("<2.16") {
		artifacts = append(artifacts, artifact{"rancher/cluster-api-addon-provider-fleet", v.fleet})
	} else {
		artifacts = append(artifacts, artifact{"rancher/cluster-api-provider-rke2-extension", v.rke2})
	}

	return artifacts
}

// expectedComponentManifests are the provider manifests, always stored on the prime registry.
func expectedComponentManifests(v versions) []artifact {
	artifacts := []artifact{
		{"rancher/cluster-api-controller-components", v.coreCAPI}, // also contains capd and kubeadm manifests
		{"rancher/cluster-api-aws-controller-components", v.aws},
		{"rancher/cluster-api-azure-controller-components", v.azure},
		{"rancher/cluster-api-gcp-controller-components", v.gcp},
		{"rancher/cluster-api-vsphere-controller-components", v.vsphere},
	}

	// RKE2 provider components v0.21.x are not available for Rancher <= 2.13, see SURE-11020
	if isRancherManagerVersion(">2.13") {
		artifacts = append(artifacts, artifact{"rancher/cluster-api-provider-rke2-components", v.rke2})
	}

	if isRancherManagerVersion("<2.16") {
		artifacts = append(artifacts, artifact{"rancher/cluster-api-addon-provider-fleet-components", v.fleet})
	}

	return artifacts
}

// rawGitHub returns the URL of a file in a GitHub repository at the given ref.
func rawGitHub(repo, ref, path string) string {
	return fmt.Sprintf("https://raw.githubusercontent.com/%s/%s/%s", repo, ref, path)
}

// toOCIVersion converts a version to an OCI-compatible tag ('+' is not allowed).
func toOCIVersion(version string) string {
	return strings.ReplaceAll(version, "+", "_")
}

// isPreRelease tells whether the Rancher version under test is an rc, head or alpha build.
func isPreRelease() bool {
	for _, marker := range []string{"-rc", "-head", "-alpha"} {
		if strings.Contains(rancherVersion, marker) {
			return true
		}
	}
	return false
}

// rancherSourceRef is the rancher/rancher git ref to read sources from: the release tag, or the head commit for prime RC builds.
func rancherSourceRef() string {
	if primeRCHeadCommit != "" {
		return primeRCHeadCommit
	}
	return "v" + rancherVersion
}

// fetchTurtlesVersions reads the Turtles version from Rancher's build.yaml and returns the git tag and the OCI chart version.
func fetchTurtlesVersions() (tag, chart string) {
	buildURL := rawGitHub("rancher/rancher", rancherSourceRef(), "build.yaml")
	GinkgoWriter.Println(buildURL)

	var build struct {
		TurtlesVersion string `yaml:"turtlesVersion"`
	}
	Expect(yaml.Unmarshal(fetchBytes(buildURL), &build)).To(Succeed())
	GinkgoWriter.Printf("Turtles version from build.yaml: %s\n", build.TurtlesVersion)

	// e.g. "108.0.0+up0.25.0" -> chart "108.0.0_up0.25.0", tag "v0.25.0"
	parts := strings.Split(build.TurtlesVersion, "+up")
	Expect(parts).To(HaveLen(2))
	tag = "v" + strings.TrimPrefix(parts[1], "v")
	GinkgoWriter.Printf("Trimmed Turtles version: %s\n", tag)

	return tag, toOCIVersion(build.TurtlesVersion)
}

// fetchProviderVersions fills in the provider versions from Turtles' config-prime.yaml.
func fetchProviderVersions(v *versions) {
	url := rawGitHub("rancher/turtles", "refs/tags/"+v.turtles, "internal/controllers/clusterctl/config-prime.yaml")

	// The clusterctl config is a yaml document embedded as a string in a ConfigMap.
	var configMap struct {
		Data struct {
			Clusterctl string `yaml:"clusterctl.yaml"`
		} `yaml:"data"`
	}
	Expect(yaml.Unmarshal(fetchBytes(url), &configMap)).To(Succeed())

	var clusterctl struct {
		Providers []struct {
			Name string `yaml:"name"`
			URL  string `yaml:"url"`
		} `yaml:"providers"`
	}
	Expect(yaml.Unmarshal([]byte(configMap.Data.Clusterctl), &clusterctl)).To(Succeed())

	// The version is the release tag in the provider URL: .../releases/<version>/...
	releaseRe := regexp.MustCompile(`/releases/([^/]+)`)
	for _, p := range clusterctl.Providers {
		matches := releaseRe.FindStringSubmatch(p.URL)
		if len(matches) != 2 {
			continue
		}
		version := matches[1]

		switch p.Name {
		case "cluster-api":
			v.coreCAPI = toOCIVersion(version) // contains '+' on 2.16
		case "rancher-fleet":
			v.fleet = version
		case "aws":
			v.aws = version
		case "azure":
			v.azure = version
		case "gcp":
			v.gcp = version
		case "vsphere":
			v.vsphere = version
		case "rke2":
			v.rke2 = version
		case "kubeadm":
			v.kubeadm = toOCIVersion(version) // contains '+' on 2.16
		}
	}
}

// fetchAsoVersion reads the ASO version from the providers chart values.yaml, it is not listed in config-prime.yaml.
func fetchAsoVersion(turtlesTag string) string {
	url := rawGitHub("rancher/turtles", "refs/tags/"+turtlesTag, "charts/rancher-turtles-providers/values.yaml")

	var values struct {
		Images struct {
			InfrastructureAzure struct {
				AzureServiceOperator struct {
					Tag string `yaml:"tag"`
				} `yaml:"azureServiceOperator"`
			} `yaml:"infrastructureAzure"`
		} `yaml:"images"`
	}
	Expect(yaml.Unmarshal(fetchBytes(url), &values)).To(Succeed())

	tag := values.Images.InfrastructureAzure.AzureServiceOperator.Tag
	GinkgoWriter.Printf("ASO version from values.yaml: %s\n", tag)
	return tag
}

// gatherVersions resolves all component versions for the Rancher version under test.
func gatherVersions() versions {
	var v versions
	v.turtles, v.turtlesChart = fetchTurtlesVersions()
	fetchProviderVersions(&v)
	v.aso = fetchAsoVersion(v.turtles)
	return v
}

// capiVersionFromRancherSource returns the CAPI controller version pinned in the Rancher sources.
func capiVersionFromRancherSource() string {
	var url, pattern string

	if isRancherManagerVersion(">=2.16") {
		url = rawGitHub("rancher/rancher", rancherSourceRef(), "build.yaml")
		pattern = `clusterAPIControllerImage: rancher/cluster-api-controller:(v[0-9]+\.[0-9]+\.[0-9]+_turtles\.[0-9]+)`
	} else {
		// package-env is read from the tag ref, not from a bare tag name
		ref := rancherSourceRef()
		if primeRCHeadCommit == "" {
			ref = "refs/tags/" + ref
		}
		url = rawGitHub("rancher/rancher", ref, "scripts/package-env")
		pattern = `CLUSTER_API_CONTROLLER_TAG=(v[0-9]+\.[0-9]+\.[0-9]+)`
	}

	matches := regexp.MustCompile(pattern).FindStringSubmatch(string(fetchBytes(url)))
	Expect(matches).To(HaveLen(2), "CAPI version not found in %s", url)
	return matches[1]
}

var _ = Describe("E2E - Airgap Precheck Tests", Label("airgap"), Ordered, func() {
	var v versions

	BeforeAll(func() {
		// Prime only: community channels would only need rancher/turtles and rancher/cluster-api-controller checked
		if !strings.Contains(rancherChannel, "prime") || isRancherManagerVersion("<2.13") {
			Skip(fmt.Sprintf("Skipping airgap precheck: requires prime channel and Rancher >= 2.13 (channel=%q, version=%s)", rancherChannel, rancherVersion))
		}

		v = gatherVersions()
	})

	It("Images exist in the registry", func() {
		// Pre-release builds are on the staging registry
		host := primeRegistry
		if isPreRelease() {
			host = stgPrimeRegistry
		}

		for _, a := range expectedArtifacts(v) {
			checkOCI(host, a.repo, a.version)
		}
	})

	It("Component manifests exist in the registry", func() {
		// Components are always stored on prime registry, even for rc/alpha releases
		for _, a := range expectedComponentManifests(v) {
			checkOCI(primeRegistry, a.repo, a.version)
		}
	})

	It("Images are listed in rancher-images.txt", func() {
		artifactPath := "v" + rancherVersion
		if primeRCHeadCommit != "" {
			artifactPath = "internal/prime/head/v" + rancherVersion
		}
		content := string(fetchBytes(fmt.Sprintf("%s/rancher/%s/rancher-images.txt", primeArtifactsURL, artifactPath)))

		for _, a := range expectedArtifacts(v) {
			expected := fmt.Sprintf("%s:%s", a.repo, a.version)
			Expect(content).To(ContainSubstring(expected), "Missing %s in rancher-images.txt", expected)
		}
	})

	It("CAPI version matches the one defined in rancher source", func() {
		capiVersion := capiVersionFromRancherSource()
		GinkgoWriter.Printf("CAPI version: %s\n", capiVersion)
		Expect(capiVersion).To(Equal(v.coreCAPI), "Mismatch between config-prime.yaml and version source")
	})
})
