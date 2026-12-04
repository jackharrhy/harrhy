---
type: C4 Component
title: '@harrhy/harbour-importers'
status: stable
groma:
  id: harbour-importers
  parent: packages
  code:
    - scanner: typescript
      file: packages/harbour-importers/src/index.ts
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/adp.ts
      symbol: adpImporter
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/custom/aker-solutions.ts
      symbol: scrapeAkerSolutions
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/ashby.ts
      symbol: ashbyImporter
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/custom/audyse.ts
      symbol: scrapeAudyse
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/bamboohr.ts
      symbol: bamboohrImporter
    - scanner: typescript
      file: packages/harbour-importers/src/events/bevy.ts
      symbol: bevyImporter
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/custom/bluedrop.ts
      symbol: scrapeBluedrop
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/custom/c-core.ts
      symbol: scrapeCCore
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/custom/canadian-blood-services.ts
      symbol: scrapeCanadianBloodServices
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/careerbeacon.ts
      symbol: careerbeaconImporter
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/custom/carnegie-learning.ts
      symbol: scrapeCarnegie
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/collage.ts
      symbol: collageImporter
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/custom/compusult.ts
      symbol: scrapeCompusult
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/custom/netbenefit.ts
      symbol: scrapeNetbenefit
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/custom/data-farms.ts
      symbol: scrapeDataFarms
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/dayforce.ts
      symbol: dayforceImporter
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/custom/digital-six.ts
      symbol: scrapeDigitalSix
    - scanner: typescript
      file: packages/harbour-importers/src/events/eventbrite.ts
      symbol: eventbriteImporter
    - scanner: typescript
      file: packages/harbour-importers/src/events/index.ts
    - scanner: typescript
      file: packages/harbour-importers/src/events/netbenefit.ts
      symbol: netbenefitImporter
    - scanner: typescript
      file: packages/harbour-importers/src/events/types.ts
    - scanner: typescript
      file: packages/harbour-importers/src/news/feed-fetch.ts
      symbol: fetchPublicFeed
    - scanner: typescript
      file: packages/harbour-importers/src/fetch.ts
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/custom/focusfs.ts
      symbol: scrapeFocusfs
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/custom/government-newfoundland-labrador.ts
      symbol: scrapeGovernmentNewfoundlandLabrador
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/greenhouse.ts
      symbol: greenhouseImporter
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/icims.ts
      symbol: icimsImporter
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/custom/intact.ts
      symbol: scrapeIntact
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/jazzhr.ts
      symbol: jazzhrImporter
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/jibe.ts
      symbol: jibeImporter
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/custom/genesis.ts
      symbol: scrapeGenesis
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/custom.ts
      symbol: customImporter
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/index.ts
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/types.ts
    - scanner: typescript
      file: packages/harbour-importers/src/technl/jobs.ts
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/kyrix.ts
      symbol: kyrixImporter
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/lever.ts
      symbol: leverImporter
    - scanner: typescript
      file: packages/harbour-importers/src/limit.ts
      symbol: createLimit
    - scanner: typescript
      file: packages/harbour-importers/src/events/luma-calendar.ts
      symbol: lumaCalendarImporter
    - scanner: typescript
      file: packages/harbour-importers/src/events/luma-events.ts
    - scanner: typescript
      file: packages/harbour-importers/src/events/luma-http.ts
    - scanner: typescript
      file: packages/harbour-importers/src/events/luma-user.ts
      symbol: lumaUserImporter
    - scanner: typescript
      file: packages/harbour-importers/src/events/meetup.ts
      symbol: meetupImporter
    - scanner: typescript
      file: packages/harbour-importers/src/news/custom/genesis.ts
      symbol: genesisScraper
    - scanner: typescript
      file: packages/harbour-importers/src/news/custom.ts
      symbol: customNewsImporter
    - scanner: typescript
      file: packages/harbour-importers/src/news/index.ts
      symbol: getNewsImporter
    - scanner: typescript
      file: packages/harbour-importers/src/news/types.ts
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/oracle-hcm.ts
      symbol: oracleHcmImporter
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/rippling.ts
      symbol: ripplingImporter
    - scanner: typescript
      file: packages/harbour-importers/src/news/rss.ts
      symbol: rssImporter
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/custom/rutter.ts
      symbol: scrapeRutter
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/successfactors.ts
      symbol: successfactorsImporter
    - scanner: typescript
      file: packages/harbour-importers/src/events/technl.ts
      symbol: technlImporter
    - scanner: typescript
      file: packages/harbour-importers/src/text.ts
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/custom/triware.ts
      symbol: scrapeTriware
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/custom/utils.ts
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/custom/verlo.ts
      symbol: scrapeVerlo
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/custom/virtual-marine.ts
      symbol: scrapeVirtualMarine
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/custom/vish.ts
      symbol: scrapeVish
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/workable.ts
      symbol: workableImporter
    - scanner: typescript
      file: packages/harbour-importers/src/jobs/workday.ts
      symbol: workdayImporter
  technology: TypeScript, Fetch, HTML/RSS/JSON
description: 60+ job board, event calendar, and news feed scrapers for Silicon Harbour.
---

Scrapes ATS platforms (Ashby, Greenhouse, Lever, Workday, etc.), Meetup/Luma/Eventbrite, and local company career pages.

## Relationships

| Source | Target | Description | Technology |
| --- | --- | --- | --- |
| [packages/harbour-importers/src/index.ts](../../../../../../packages/harbour-importers/src/index.ts) | [External Job & Event Boards](../../../../../externals/external-job-event-boards.md "external-job-event-boards") | Scrapes job, event, and news feeds | HTTP, JSON, RSS, HTML |
