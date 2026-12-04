/** Every section of the site, in three lists. The footer shows them, and so does the menu on a narrow screen. */
export const SECTIONS: [string, [string, string][]][] = [
  [
    "Learn",
    [
      ["Overview", "/overview/"],
      ["Quickstart", "/quickstart/"],
      ["Demos", "/demos/"],
      ["Videos", "/videos/"],
      ["Implementation kit", "/kit/"],
    ],
  ],
  [
    "Reference",
    [
      ["Specification", "/spec/"],
      ["Schemas", "/schemas/"],
      ["Field dictionary", "/fields/"],
      ["Registry", "/registry/"],
      ["Integration check", "/check/"],
    ],
  ],
  [
    "Project",
    [
      ["Changelog", "/changelog/"],
      ["Versioning", "/versioning/"],
      ["Contributing", "/contributing/"],
      ["Governance", "/governance/"],
      ["Security", "/security/"],
      ["License", "/license/"],
    ],
  ],
];
