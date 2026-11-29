export const registry = [
  {
    "control_id": "S01",
    "cadence": "pre-merge",
    "label": "CI exact SHA",
    "coverage": "E",
    "owner_role": "delivery",
    "issue_ref": "#626/#627",
    "finding_ref": "F12",
    "blocking_scope": "pre-merge",
    "predicates": [
      "ci_required_checks"
    ]
  },
  {
    "control_id": "S02",
    "cadence": "pre-merge",
    "label": "Independent review and scope",
    "coverage": "P",
    "owner_role": "delivery",
    "issue_ref": "#623/#334",
    "finding_ref": "F15/F28",
    "blocking_scope": "pre-merge",
    "predicates": [
      "independent_review",
      "scope_review"
    ]
  },
  {
    "control_id": "S03",
    "cadence": "pre-merge",
    "label": "Secret scan",
    "coverage": "E",
    "owner_role": "security",
    "issue_ref": "#501/#618",
    "finding_ref": "F05/F08",
    "blocking_scope": "pre-merge",
    "predicates": [
      "secret_scan"
    ]
  },
  {
    "control_id": "S04",
    "cadence": "pre-merge",
    "label": "Tenant, auth and product contracts",
    "coverage": "P",
    "owner_role": "security",
    "issue_ref": "#531/D16",
    "finding_ref": "F03/F04/F07",
    "blocking_scope": "pre-merge",
    "predicates": [
      "tenant_contract",
      "native_nile_contract",
      "product_contract"
    ]
  },
  {
    "control_id": "S05",
    "cadence": "pre-merge",
    "label": "Documentation and routes",
    "coverage": "P",
    "owner_role": "architecture",
    "issue_ref": "#226/#478/#501",
    "finding_ref": "F13/F27",
    "blocking_scope": null,
    "predicates": [
      "documentation_policy",
      "canonical_routes"
    ]
  },
  {
    "control_id": "S06",
    "cadence": "pre-build",
    "label": "Immutable provenance",
    "coverage": "E",
    "owner_role": "delivery",
    "issue_ref": "#569/#626",
    "finding_ref": "F11/F12",
    "blocking_scope": "pre-build",
    "predicates": [
      "source_provenance",
      "immutable_registry"
    ]
  },
  {
    "control_id": "S07",
    "cadence": "pre-build",
    "label": "Component scope and reuse",
    "coverage": "P",
    "owner_role": "delivery",
    "issue_ref": "#626/#627/#699",
    "finding_ref": "F02/F12",
    "blocking_scope": null,
    "predicates": [
      "component_scope",
      "reuse_decision"
    ]
  },
  {
    "control_id": "S08",
    "cadence": "pre-build",
    "label": "Cost, admission and reproducibility",
    "coverage": "P",
    "owner_role": "delivery",
    "issue_ref": "#569/D15",
    "finding_ref": "F11/F30",
    "blocking_scope": "pre-build",
    "predicates": [
      "owner_intent",
      "reproducibility",
      "zero_incremental_cost"
    ]
  },
  {
    "control_id": "S09",
    "cadence": "pre-deploy",
    "label": "DEV admission and approved route",
    "coverage": "E",
    "owner_role": "delivery",
    "issue_ref": "#501/#478",
    "finding_ref": "F05/F06/F13",
    "blocking_scope": "pre-deploy",
    "predicates": [
      "dev_admission",
      "approved_route",
      "candidate_provenance"
    ]
  },
  {
    "control_id": "S10",
    "cadence": "pre-deploy",
    "label": "Service/Search compatibility",
    "coverage": "P",
    "owner_role": "architecture",
    "issue_ref": "#699",
    "finding_ref": "F02",
    "blocking_scope": "pre-deploy",
    "predicates": [
      "compatibility_contract"
    ]
  },
  {
    "control_id": "S11",
    "cadence": "pre-deploy",
    "label": "Quiescence and lock",
    "coverage": "P",
    "owner_role": "operations",
    "issue_ref": "#520/#699",
    "finding_ref": "F09/F10",
    "blocking_scope": "pre-deploy",
    "predicates": [
      "quiescence",
      "lock_ownership"
    ]
  },
  {
    "control_id": "S12",
    "cadence": "pre-deploy",
    "label": "Rollback and protected references",
    "coverage": "P",
    "owner_role": "operations",
    "issue_ref": "#618/#478",
    "finding_ref": "F16/F26/F31",
    "blocking_scope": "pre-deploy",
    "predicates": [
      "rollback_ready",
      "protected_refs"
    ]
  },
  {
    "control_id": "S13",
    "cadence": "post-deploy",
    "label": "Health and DB",
    "coverage": "E",
    "owner_role": "operations",
    "issue_ref": "#531",
    "finding_ref": "F07",
    "blocking_scope": "post-deploy",
    "predicates": [
      "health",
      "db_health"
    ]
  },
  {
    "control_id": "S14",
    "cadence": "post-deploy",
    "label": "Traffic, tag, digest, terminal",
    "coverage": "E",
    "owner_role": "operations",
    "issue_ref": "#618/#699",
    "finding_ref": "F02/F20",
    "blocking_scope": "post-deploy",
    "predicates": [
      "traffic",
      "tag_policy",
      "digest_match",
      "terminal_success"
    ]
  },
  {
    "control_id": "S15",
    "cadence": "post-deploy",
    "label": "Functional acceptance",
    "coverage": "P",
    "owner_role": "product",
    "issue_ref": "#531/#520",
    "finding_ref": "F03/F07/F23",
    "blocking_scope": "post-deploy",
    "predicates": [
      "functional_acceptance"
    ]
  },
  {
    "control_id": "S16",
    "cadence": "daily",
    "label": "GitHub snapshot freshness only",
    "coverage": "E",
    "owner_role": "delivery",
    "issue_ref": "#211/#222/#227",
    "finding_ref": "CP18",
    "blocking_scope": null,
    "predicates": [
      "snapshot_freshness"
    ]
  },
  {
    "control_id": "S17",
    "cadence": "daily",
    "label": "Runtime drift",
    "coverage": "P",
    "owner_role": "operations",
    "issue_ref": "#478/#618/#699",
    "finding_ref": "F02/F13/F26",
    "blocking_scope": null,
    "predicates": [
      "runtime_drift"
    ]
  },
  {
    "control_id": "S18",
    "cadence": "daily",
    "label": "Errors, retry and locks (not performance)",
    "coverage": "P",
    "owner_role": "operations",
    "issue_ref": "#520; #659 exclusive performance",
    "finding_ref": "F09/F10/F29",
    "blocking_scope": null,
    "predicates": [
      "reliability_trend",
      "lock_state"
    ]
  },
  {
    "control_id": "S19",
    "cadence": "daily",
    "label": "Quota and cost anomaly",
    "coverage": "P",
    "owner_role": "finops",
    "issue_ref": "#552/D15",
    "finding_ref": "F21/F30",
    "blocking_scope": null,
    "predicates": [
      "quota_usage",
      "cost_anomaly"
    ]
  },
  {
    "control_id": "S20",
    "cadence": "daily",
    "label": "Scheduler and one-run policy",
    "coverage": "P",
    "owner_role": "operations",
    "issue_ref": "#520/#523",
    "finding_ref": "F09/F24",
    "blocking_scope": null,
    "predicates": [
      "scheduler_policy",
      "single_run"
    ]
  },
  {
    "control_id": "S21",
    "cadence": "weekly",
    "label": "Branches, PR and issue coherence",
    "coverage": "P",
    "owner_role": "delivery",
    "issue_ref": "#623/#669",
    "finding_ref": "F14/F15/D02",
    "blocking_scope": null,
    "predicates": [
      "branch_inventory",
      "pr_issue_coherence"
    ]
  },
  {
    "control_id": "S22",
    "cadence": "weekly",
    "label": "Build and workflow fanout",
    "coverage": "P",
    "owner_role": "delivery",
    "issue_ref": "#626/#627/#501",
    "finding_ref": "F12/F13",
    "blocking_scope": null,
    "predicates": [
      "workflow_fanout"
    ]
  },
  {
    "control_id": "S23",
    "cadence": "weekly",
    "label": "Artifact, resource and secret refs",
    "coverage": "P",
    "owner_role": "operations",
    "issue_ref": "#618",
    "finding_ref": "F08/F16/F20",
    "blocking_scope": null,
    "predicates": [
      "artifact_refs",
      "resource_refs",
      "secret_refs"
    ]
  },
  {
    "control_id": "S24",
    "cadence": "weekly",
    "label": "Workspace count and bytes",
    "coverage": "P",
    "owner_role": "operations",
    "issue_ref": "#593/#589",
    "finding_ref": "F19",
    "blocking_scope": null,
    "predicates": [
      "workspace_capacity"
    ]
  },
  {
    "control_id": "S25",
    "cadence": "monthly",
    "label": "Volumetry, quota and utilization",
    "coverage": "P",
    "owner_role": "operations",
    "issue_ref": "#552",
    "finding_ref": "F21/F22/F29",
    "blocking_scope": null,
    "predicates": [
      "volumetry",
      "provider_quota",
      "utilization"
    ]
  },
  {
    "control_id": "S26",
    "cadence": "monthly",
    "label": "Retention and protection",
    "coverage": "P",
    "owner_role": "operations",
    "issue_ref": "#618/D04",
    "finding_ref": "F17/F18",
    "blocking_scope": null,
    "predicates": [
      "retention_policy",
      "protected_generations"
    ]
  },
  {
    "control_id": "S27",
    "cadence": "monthly",
    "label": "FinOps and unit cost",
    "coverage": "L",
    "owner_role": "finops",
    "issue_ref": "D15/G01",
    "finding_ref": "F30",
    "blocking_scope": null,
    "predicates": [
      "metered_cost_period",
      "unit_cost_denominator"
    ]
  },
  {
    "control_id": "S28",
    "cadence": "monthly",
    "label": "GOV85 effort",
    "coverage": "L",
    "owner_role": "delivery",
    "issue_ref": "#623/#490 deferred",
    "finding_ref": "F28",
    "blocking_scope": null,
    "predicates": [
      "comparable_effort",
      "gate_preservation"
    ]
  },
  {
    "control_id": "S29",
    "cadence": "quarterly",
    "label": "Architecture, dependencies and docs",
    "coverage": "P",
    "owner_role": "architecture",
    "issue_ref": "Discovery #49/#226",
    "finding_ref": "F25/F26/F27/F32",
    "blocking_scope": null,
    "predicates": [
      "architecture_review",
      "dependency_review",
      "documentation_coherence"
    ]
  },
  {
    "control_id": "S30",
    "cadence": "quarterly",
    "label": "D16 IAM/WIF and security",
    "coverage": "P",
    "owner_role": "security",
    "issue_ref": "D16/#501/#531/#618",
    "finding_ref": "F03-F08/F13",
    "blocking_scope": "pilot",
    "predicates": [
      "effective_iam",
      "wif_trust",
      "rollback_fault",
      "tenant_registry",
      "negative_auth"
    ]
  },
  {
    "control_id": "S31",
    "cadence": "quarterly",
    "label": "Capacity and admission",
    "coverage": "P",
    "owner_role": "architecture",
    "issue_ref": "Discovery #49/#552",
    "finding_ref": "F21/F22/F29",
    "blocking_scope": null,
    "predicates": [
      "capacity_target",
      "quota_headroom",
      "admission_policy"
    ]
  },
  {
    "control_id": "S32",
    "cadence": "quarterly",
    "label": "Recovery readiness",
    "coverage": "P",
    "owner_role": "operations",
    "issue_ref": "Discovery #49/#531",
    "finding_ref": "F31/D07",
    "blocking_scope": "pre-destructive",
    "predicates": [
      "restore_readiness",
      "rpo_rto",
      "backup_refs"
    ]
  }
];
