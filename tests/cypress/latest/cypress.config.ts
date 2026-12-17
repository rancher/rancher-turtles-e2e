import {defineConfig} from 'cypress'
import {afterSpecHook} from 'cypress-qase-reporter/hooks';
import {mkdirSync, writeFileSync} from 'fs';
import {basename} from 'path';
import {plugin as cypressGrepPlugin} from '@cypress/grep/plugin';

const qaseAPIToken = process.env.QASE_API_TOKEN

// Per-spec results, uploaded as an artifact and aggregated by .github/scripts/e2e-report.py
function writeSpecResults(results?: CypressCommandLine.RunResult) {
  if (!results) return; // only set in `cypress run`
  const phase = process.env.IS_RANCHER_UPGRADED === 'true' ? 'after-upgrade' : 'main';
  mkdirSync('./test-results', {recursive: true});
  writeFileSync(`./test-results/${phase}-${basename(results.spec.relative)}.json`, JSON.stringify({
    tags: process.env.GREPTAGS,
    phase,
    spec: results.spec.relative,
    tests: results.tests.map((t) => ({title: t.title, state: t.state, error: t.displayError})),
  }));
}

export default defineConfig({
  defaultCommandTimeout: 30000,
  video: true,
  reporter: 'cypress-multi-reporters',
  reporterOptions: {
    reporterEnabled: 'cypress-mochawesome-reporter, cypress-qase-reporter',
    cypressMochawesomeReporterReporterOptions: {
      charts: true,
    },
    cypressQaseReporterReporterOptions: {
      mode: "testops",
        debug: false,
        testops: {
          api: {
           token: qaseAPIToken,
          },
          project: 'RT',
          uploadAttachments: true,
          run: {
            complete: true,
          },
        },
      framework: {
        cypress: {
          screenshotsFolder: './screenshots',
        },
      },
    },
  },
  expose: {
    "grepFilterSpecs": true
  },
  e2e: {
    // We've imported your old cypress plugins here.
    // You may want to clean this up later by importing these.
    setupNodeEvents(on, config) {
      // Help for memory issues.
      // Ref: https://www.bigbinary.com/blog/how-we-fixed-the-cypress-out-of-memory-error-in-chromium-browsers
      on("before:browser:launch", (browser, launchOptions) => {

        if (["chrome", "edge"].includes(browser.name)) {
          launchOptions.args.push("--no-sandbox");
          launchOptions.args.push("--disable-gpu");
          launchOptions.args.push("--use-gl=swiftshader"); // Forces software rendering safely
          launchOptions.args.push("--js-flags=--max-old-space-size=8192");
          launchOptions.args.push("--disable-dev-shm-usage");
        }
        return launchOptions;
      });
      require('./plugins/index.ts')(on, config);
      require('cypress-qase-reporter/plugin')(on, config);
      require('cypress-qase-reporter/metadata')(on);
      // Cypress keeps one handler per event, and the qase plugin needs after:run, so results are written here
      on('after:spec', async (spec, results) => {
        writeSpecResults(results);
        return await afterSpecHook(spec, config);
      });
      on('before:spec', () => {
        // Writes QASE_TESTOPS_RUN_ID to a file before running each spec
        // and overwrites it with the same content over and over again
        // but it is ok as the value is the same during the whole run.
        // Later this file is used as output value in .github/workflows/master-e2e.yaml for:
        // 1) Marking cancelled test run in Qase TestOps as Completed
        // 2) Linking the run in the summary
        const qaseRunId = process.env.QASE_TESTOPS_RUN_ID;
        if (qaseRunId) {
          // process.stdout.write(`QASE_TESTOPS_RUN_ID=${qaseRunId}\n`);
          writeFileSync('./QASE_TESTOPS_RUN_ID.txt', qaseRunId, {encoding: 'utf8'});
        } else {
          // process.stdout.write('QASE_TESTOPS_RUN_ID is not set.\n');
        }
        // Output all environment variables to stdout for debugging purposes
        // for (const [key, value] of Object.entries(process.env)) {
        //   process.stdout.write(`${key}=${value}\n`);
        // }
      });
      let runAborted = false;
      on('task', {
        suiteLog(message) {
          console.log(message);
          return null; // Tasks must return a value or null
        },
        // Run-wide fail-fast flag (see support/e2e.ts); in-memory, so it resets on every `cypress run`
        markRunAborted() {
          runAborted = true;
          return null;
        },
        isRunAborted() {
          return runAborted;
        },
      });
      cypressGrepPlugin(config);
      return config;
    },
    supportFile: './support/e2e.ts',
    fixturesFolder: './fixtures',
    screenshotsFolder: './screenshots',
    videosFolder: './videos',
    downloadsFolder: './downloads',
    specPattern: 'e2e/*.spec.ts',
  },
})
