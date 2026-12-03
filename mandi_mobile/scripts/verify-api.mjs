import assert from "node:assert/strict";
import { test } from "node:test";
import { AxiosError, CanceledError } from "axios";

import { apiClient } from "../src/lib/api-client.ts";
import { createQueryClient } from "../src/lib/query-client.ts";
import { getMajazDosageForms, getMajazPage } from "../src/features/medicines/api/majaz.ts";
import { medicineKeys } from "../src/features/medicines/feature-keys.ts";
import { DEFAULT_MAJAZ_FILTERS } from "../src/features/medicines/constants.ts";
import { clearMajazFilters, setMajazFilterOption } from "../src/features/medicines/filter-selection.ts";

// Use an Axios adapter to exercise requests without contacting a backend.
function response(config, data = { id: 1 }, status = 200) {
  return { config, data, status, statusText: String(status), headers: {} };
}

test("Majaz requests send the page and active criteria to the registration API", async () => {
  const { adapter, baseURL } = apiClient.defaults;
  const signal = new AbortController().signal;
  const filters = { category: ["OTC", "POM"], dosageForm: ["Film coated tablet", "Powder, oral"], type: [] };
  const page = { count: 0, next: null, previous: null, results: [] };
  apiClient.defaults.baseURL = "https://api.example.test";
  apiClient.defaults.adapter = async (config) => {
    assert.equal(config.url, "/api/registration/majaz/");
    assert.equal(config.signal, signal);
    const url = new URL(apiClient.getUri(config));
    assert.deepEqual(url.searchParams.getAll("category"), filters.category);
    assert.deepEqual(url.searchParams.getAll("dosage_form"), filters.dosageForm);
    assert.equal(url.searchParams.has("type"), false);
    assert.equal(url.searchParams.get("page"), "2");
    assert.equal(url.searchParams.get("search"), "A01");
    return response(config, page);
  };

  try {
    assert.deepEqual(await getMajazPage(2, "A01", filters, signal), page);
    assert.notDeepEqual(medicineKeys.majazList("A01", filters), medicineKeys.majazList("A01", { ...filters, type: ["basic"] }));
    assert.notDeepEqual(medicineKeys.majazList("A01", filters), medicineKeys.majazList("A01", { ...filters, dosageForm: [] }));
  } finally {
    Object.assign(apiClient.defaults, { adapter, baseURL });
  }
});

test("filter selections accumulate, remove individually, and clear by group", () => {
  let filters = setMajazFilterOption(DEFAULT_MAJAZ_FILTERS, "category", "POM", true);
  filters = setMajazFilterOption(filters, "category", "OTC", true);
  filters = setMajazFilterOption(filters, "type", "basic", true);
  assert.deepEqual(filters, { category: ["OTC", "POM"], dosageForm: [], type: ["basic"] });
  assert.equal(setMajazFilterOption(filters, "category", "OTC", true), filters);
  filters = setMajazFilterOption(filters, "category", "OTC", false);
  assert.deepEqual(filters, { category: ["POM"], dosageForm: [], type: ["basic"] });
  assert.deepEqual(clearMajazFilters(filters, "category"), { category: [], dosageForm: [], type: ["basic"] });
  assert.equal(clearMajazFilters(filters, "all"), DEFAULT_MAJAZ_FILTERS);
});

test("Majaz dosage form options are fetched from the registration API", async () => {
  const { adapter, baseURL } = apiClient.defaults;
  const signal = new AbortController().signal;
  apiClient.defaults.baseURL = "https://api.example.test";
  apiClient.defaults.adapter = async (config) => {
    assert.equal(config.url, "/api/registration/majaz/dosage-forms/");
    assert.equal(config.signal, signal);
    return response(config, ["Capsule", "Tablet"]);
  };

  try {
    assert.deepEqual(await getMajazDosageForms(signal), ["Capsule", "Tablet"]);
  } finally {
    Object.assign(apiClient.defaults, { adapter, baseURL });
  }
});

test("fresh queries reuse cached Axios data", async () => {
  const client = createQueryClient();
  let requests = 0;
  const options = {
    queryKey: ["verification", "cache"],
    queryFn: async ({ signal }) => {
      const result = await apiClient.get("/verification", {
        baseURL: "https://api.example.test",
        signal,
        adapter: async (config) => {
          requests++;
          return response(config);
        },
      });
      return result.data;
    },
  };
  try {
    assert.deepEqual(await client.fetchQuery(options), { id: 1 });
    assert.deepEqual(await client.fetchQuery(options), { id: 1 });
    assert.equal(requests, 1);
  } finally {
    client.clear();
  }
});

test("canceling a query aborts its Axios request", async () => {
  const client = createQueryClient();
  const queryKey = ["verification", "cancellation"];
  let aborted = false;
  let markStarted;
  const started = new Promise((resolve) => { markStarted = resolve; });
  const request = client.fetchQuery({
    queryKey,
    queryFn: ({ signal }) => apiClient.get("/verification", {
      baseURL: "https://api.example.test",
      signal,
      adapter: (config) => new Promise((_resolve, reject) => {
        config.signal.addEventListener("abort", () => {
          aborted = true;
          reject(new CanceledError());
        }, { once: true });
        markStarted();
      }),
    }),
  });
  const rejected = assert.rejects(request);
  try {
    await started;
    await client.cancelQueries({ queryKey });
    await rejected;
    assert.equal(aborted, true);
  } finally {
    client.clear();
  }
});

for (const status of [401, 503]) {
  test(`HTTP ${status} uses the expected retry policy`, async () => {
    const client = createQueryClient();
    let requests = 0;
    try {
      await assert.rejects(client.fetchQuery({
        queryKey: ["verification", "retry", status],
        retryDelay: 0,
        queryFn: () => apiClient.get("/verification", {
          baseURL: "https://api.example.test",
          adapter: async (config) => {
            requests++;
            throw new AxiosError("Request failed", "ERR_BAD_RESPONSE", config,
              undefined, response(config, null, status));
          },
        }),
      }));
      assert.equal(requests, status === 503 ? 3 : 1);
    } finally {
      client.clear();
    }
  });
}
