// Generated from the API contract by `npm run client-types`. Do not edit.
export interface paths {
    "/signalk/v2/api/resources/shipkeeperSystems": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List systems, keyed by ID. */
        get: operations["listSystems"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/signalk/v2/api/resources/shipkeeperSystems/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read one system. */
        get: operations["getSystem"];
        /**
         * Create or edit one system. Name and parent.
         * @description To create, choose a new UUID and leave out the revision or send 0. To edit, send the revision you read. Fields left out keep their values. After a lost response, read the ID back before trying again.
         */
        put: operations["putSystem"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/signalk/v2/api/resources/shipkeeperLocations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List locations, keyed by ID. */
        get: operations["listLocations"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/signalk/v2/api/resources/shipkeeperLocations/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read one location. */
        get: operations["getLocation"];
        /**
         * Create or edit one location. Name and parent.
         * @description To create, choose a new UUID and leave out the revision or send 0. To edit, send the revision you read. Fields left out keep their values. After a lost response, read the ID back before trying again.
         */
        put: operations["putLocation"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/signalk/v2/api/resources/shipkeeperParties": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List parties, keyed by ID. */
        get: operations["listParties"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/signalk/v2/api/resources/shipkeeperParties/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read one party. */
        get: operations["getParty"];
        /**
         * Create or edit one party. People and organizations.
         * @description To create, choose a new UUID and leave out the revision or send 0. To edit, send the revision you read. Fields left out keep their values. After a lost response, read the ID back before trying again.
         */
        put: operations["putParty"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/signalk/v2/api/resources/shipkeeperModels": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List models, keyed by ID. */
        get: operations["listModels"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/signalk/v2/api/resources/shipkeeperModels/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read one model. */
        get: operations["getModel"];
        /**
         * Create or edit one model. Manufacturer, model number and variant.
         * @description To create, choose a new UUID and leave out the revision or send 0. To edit, send the revision you read. Fields left out keep their values. After a lost response, read the ID back before trying again.
         */
        put: operations["putModel"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/signalk/v2/api/resources/shipkeeperComponents": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List components, keyed by ID. */
        get: operations["listComponents"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/signalk/v2/api/resources/shipkeeperComponents/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read one component. */
        get: operations["getComponent"];
        /**
         * Create or edit one component. Registering needs a name, a location and at least one system.
         * @description To create, choose a new UUID and leave out the revision or send 0. To edit, send the revision you read. Fields left out keep their values. After a lost response, read the ID back before trying again.
         */
        put: operations["putComponent"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/signalk/v2/api/resources/shipkeeperTemplates": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List recommendations, keyed by ID. */
        get: operations["listRecommendations"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/signalk/v2/api/resources/shipkeeperTemplates/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read one recommendation. */
        get: operations["getRecommendation"];
        /**
         * Create or edit one recommendation. New terms that affect outstanding tasks need changeRecommendation.
         * @description To create, choose a new UUID and leave out the revision or send 0. To edit, send the revision you read. Fields left out keep their values. After a lost response, read the ID back before trying again.
         */
        put: operations["putRecommendation"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/signalk/v2/api/resources/shipkeeperDocuments": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List documents, keyed by ID. */
        get: operations["listDocuments"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/signalk/v2/api/resources/shipkeeperDocuments/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read one document. */
        get: operations["getDocument"];
        /**
         * Create or edit one document. Creates external references and edits descriptions.
         * @description To create, choose a new UUID and leave out the revision or send 0. To edit, send the revision you read. Fields left out keep their values. After a lost response, read the ID back before trying again.
         */
        put: operations["putDocument"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/signalk/v2/api/resources/shipkeeperMeters": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List meters, keyed by ID. */
        get: operations["listMeters"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/signalk/v2/api/resources/shipkeeperMeters/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read one meter. */
        get: operations["getMeter"];
        /**
         * Create or edit one meter. Configuration only. Readings and offsets have their own operations.
         * @description To create, choose a new UUID and leave out the revision or send 0. To edit, send the revision you read. Fields left out keep their values. After a lost response, read the ID back before trying again.
         */
        put: operations["putMeter"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/signalk/v2/api/resources/shipkeeperDefinitions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List schedules, keyed by ID. */
        get: operations["listSchedules"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/signalk/v2/api/resources/shipkeeperDefinitions/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read one schedule. */
        get: operations["getSchedule"];
        /**
         * Create or edit one schedule. Your own schedules, plus the meter, lead times and defaults of any schedule.
         * @description To create, choose a new UUID and leave out the revision or send 0. To edit, send the revision you read. Fields left out keep their values. After a lost response, read the ID back before trying again.
         */
        put: operations["putSchedule"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/signalk/v2/api/resources/shipkeeperTasks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List tasks, keyed by ID. */
        get: operations["listTasks"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/signalk/v2/api/resources/shipkeeperTasks/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read one task. */
        get: operations["getTask"];
        /**
         * Create or edit one task. Creates one-off tasks and edits ordinary fields. It cannot complete or cancel.
         * @description To create, choose a new UUID and leave out the revision or send 0. To edit, send the revision you read. Fields left out keep their values. After a lost response, read the ID back before trying again.
         */
        put: operations["putTask"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Check that ShipKeeper is running, and which version. */
        get: operations["getStatus"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/dashboard": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Summarize what is overdue, due, critical and coming up, with recent services and meter status. */
        get: operations["getDashboard"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/equipment": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Find equipment by system, location, assembly and text. Filters combine, and each unit appears once. */
        get: operations["exploreEquipment"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/equipment/summaries": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Count overdue, due, critical and uncertain tasks on each unit. */
        get: operations["getMaintenanceSummaries"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/components/{componentId}/model/review": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Show which schedules a model change would retire, and which the new model supplies. */
        post: operations["reviewModelChange"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/components/{componentId}/model": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Change or clear a unit's model. Its old schedules retire with their history.
         * @description Match an old schedule to a recommendation of the new model to carry its last service over as the starting point. Outstanding tasks on retiring schedules are canceled, and each must be listed.
         */
        post: operations["changeComponentModel"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/components/{componentId}/retirement": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List the parts, outstanding tasks and schedules to decide on before retiring or replacing a unit. */
        get: operations["reviewRetirement"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/components/{componentId}/retirement/preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Show the resulting assemblies without saving anything. */
        post: operations["previewRetirement"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/components/{componentId}/retire": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Retire a unit, optionally registering its replacement in the same step.
         * @description The retired unit keeps its ID and history. A replacement gets a new ID and fresh schedules. Transferred tasks become one-off tasks on the replacement and earn no service credit on the old unit.
         */
        post: operations["retireComponent"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/records/{type}/{id}/remove": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Delete a record that nothing refers to. Retire equipment that was really aboard. */
        post: operations["removeRecord"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/templates/{templateId}/review": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Show how new terms for a recommendation would affect every schedule that uses it. */
        post: operations["reviewRecommendationChange"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/templates/{templateId}/procedure": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Save new terms for a recommendation, deciding for each outstanding task whether they apply to it. */
        post: operations["changeRecommendation"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/templates/{templateId}/removal": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List the schedules and outstanding tasks that removing a recommendation would affect. */
        get: operations["reviewRecommendationRemoval"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/templates/{templateId}/remove": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Remove a recommendation and retire its schedules, keeping their history. */
        post: operations["removeRecommendation"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/schedules/{definitionId}/review": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Show how new terms for your own schedule would affect it. */
        post: operations["reviewScheduleChange"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/schedules/{definitionId}/procedure": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Save new terms for your own schedule, deciding whether they apply to its outstanding task. */
        post: operations["changeSchedule"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/schedules/{definitionId}/baseline": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Choose where a schedule starts when there is no service history: due now, a date or reading, or undecided.
         * @description Only record what the owner states. This never creates a service record. A later service replaces it.
         */
        post: operations["setScheduleBaseline"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/schedules/{definitionId}/suspend": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Pause a schedule that has no outstanding task. */
        post: operations["suspendSchedule"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/schedules/{definitionId}/resume": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Resume a paused schedule. A task still due comes back unless service has been recorded since. */
        post: operations["resumeSchedule"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/schedules/{definitionId}/next": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create the next scheduled task now, or return the one that already exists. */
        post: operations["createNextOccurrence"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/schedules/{definitionId}/resolve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Settle an outstanding task that newer service evidence contradicts.
         * @description reschedule keeps the task with new due points. cancelObsolete cancels it and needs a reason. completeExisting records the evidence as the completion of the task, and applies only to new evidence.
         */
        post: operations["resolveScheduleConflict"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/schedules/{definitionId}/forecast": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Say when one schedule is next due, and what is missing if that is unclear. */
        get: operations["getForecast"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/upcoming": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List the next occurrence of every active schedule, except tasks already due. */
        get: operations["listUpcoming"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/meters/{meterId}/readings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List stored readings, newest first, including any held for review. */
        get: operations["listReadings"];
        put?: never;
        /**
         * Enter a current reading by hand. A lower reading is held for review.
         * @description Refused for a meter that is read only from Signal K. For a past service, give the reading with the service instead.
         */
        post: operations["recordReading"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/meters/{meterId}/offsets": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List the adjustments, resets and replacements of a meter. */
        get: operations["listMeterOffsets"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/meters/{meterId}/offset": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Correct cumulative usage without changing the reading or any service record. */
        post: operations["adjustMeterOffset"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/meters/{meterId}/reset": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Confirm that a counter was reset or replaced, so cumulative usage continues. */
        post: operations["confirmMeterReset"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/meters/{meterId}/review/preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Show what confirming a reset, or discarding readings, would do to each reading waiting for review. Saves nothing.
         * @description Give either reset or discard, with the values you would send to confirmMeterReset or dismissHeldReadings.
         */
        post: operations["previewMeterReview"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/meters/{meterId}/dismiss": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Discard readings that were wrong: the held ones, or the last accepted one if that was the mistake.
         * @description Held readings that fit the remaining ones are accepted. A service completed with a discarded reading loses its usage credit until it is corrected.
         */
        post: operations["dismissHeldReadings"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/tasks/outstanding": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List outstanding tasks that match every filter given. */
        get: operations["listOutstandingTasks"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/tasks/canceled": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List canceled tasks with their reasons, newest first. They are in no other list. */
        get: operations["listCanceledTasks"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/tasks/{taskId}/evaluation": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read one task with its current due status. */
        get: operations["getTaskItem"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/tasks/{taskId}/complete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Record that an outstanding task was done. A job with open steps cannot be completed. */
        post: operations["completeTask"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/tasks/{taskId}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Cancel a pending task. A scheduled task needs a reason and a choice of skip or suspend.
         * @description skip moves past this occurrence only, and only once it is due. suspend pauses the schedule. Neither counts as service.
         */
        post: operations["cancelTask"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/tasks/{taskId}/return": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Take a scheduled task created early off the active list until it is due. */
        post: operations["returnTaskToForecast"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/tasks/{taskId}/follow-up": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create a new task for a problem that a completed task did not solve. */
        post: operations["createFollowUp"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/history": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List completed services that match every filter, with totals for all of them. */
        get: operations["listServiceHistory"];
        put?: never;
        /**
         * Enter one past service. Search the history first, so it is not entered twice.
         * @description Name the schedule it counts toward, or give a title and target. Leave dates and readings unknown unless the evidence states them. If the service contradicts an outstanding task, the outcome is reviewRequired: nothing is recorded until resolveScheduleConflict.
         */
        post: operations["recordService"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/tasks/{taskId}/correct": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Correct details of a completed service in place. Fields left out stay as they are. */
        post: operations["correctService"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/tasks/{taskId}/undo": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Return a task completed by mistake to pending. If the task was done but failed, create a follow-up instead. */
        post: operations["undoCompletion"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/tasks/{taskId}/delete-entry": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Delete a past service that was entered by mistake. Linked documents stay. */
        post: operations["deleteServiceEntry"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/links/{ownerKind}/{ownerId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List the documents linked to a model, recommendation or task. */
        get: operations["listDocumentLinks"];
        put?: never;
        /** Link an indexed document. Link one invoice to every service it covers. */
        post: operations["linkDocument"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/links/{ownerKind}/{ownerId}/remove": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Remove one link. The document and its other links stay. */
        post: operations["unlinkDocument"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/documents/{documentId}/content": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read the stored file of an uploaded document. */
        get: operations["downloadDocument"];
        put?: never;
        /**
         * Store a file and index it as a new document.
         * @description At most 250 MB. Choose a new UUID for the document. Sending the same file to the same ID again is safe. To index something kept elsewhere, use putDocument.
         */
        post: operations["uploadDocument"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/history/export/preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Count the services an export would cover, and list the documents that support them. */
        post: operations["previewHistoryExport"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/history/export": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Export service history as CSV or PDF, alone or in a ZIP with its supporting documents.
         * @description In a CSV, text that a spreadsheet would run as a formula starts with an apostrophe.
         */
        post: operations["exportHistory"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/generation": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read the settings, the last successful run and any unresolved failure. */
        get: operations["getGenerationStatus"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/generation/settings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Change generation settings. Turning generation on evaluates every schedule at once.
         * @description Turn generation on only when the owner asks. It confirms that past services have been entered.
         */
        post: operations["updateGenerationSettings"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/generation/preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Show what generation would do now, even while it is off. Saves nothing. */
        get: operations["previewGeneration"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/generation/run": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Evaluate every schedule now. Refused while generation is off. Safe to repeat. */
        post: operations["runGeneration"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/generation/runs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List past runs, newest first. */
        get: operations["listGenerationRuns"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/generation/runs/{runId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read one run with its result for every schedule. */
        get: operations["getGenerationRun"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/plugins/signalk-shipkeeper/validate/{collection}/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Check a record before writing it, or find out why a write was refused. Saves nothing. */
        post: operations["validateRecord"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        Error: {
            /** @description Stable identifier for the problem. */
            code: string;
            /** @description Explanation for a person. */
            message: string;
            /** @description Problems by input field. */
            fields?: {
                [key: string]: string;
            };
            /** @description Values needed to recover, by code. */
            details?: {
                [key: string]: unknown;
            };
        };
        ResourceVersion: {
            /** @description Collection of the record. */
            type: string;
            /** Format: uuid */
            id?: string;
            /** @description Increases on each edit. Send the value you read when editing. */
            revision: number;
        };
        Quantity: {
            /** @enum {string} */
            kind: "runtime" | "distance" | "cycles" | "volume" | "custom";
            /** @description Storage unit: s, m, count or m3, or your own for custom. */
            unit: string;
            /** @description Custom quantities only. */
            name: string | null;
        };
        QuantityInput: {
            /** @enum {string} */
            kind: "runtime" | "distance" | "cycles" | "volume" | "custom";
            /** @description Required for custom. Otherwise the standard unit. */
            unit?: string;
            /** @description Required for custom. */
            name?: string | null;
        };
        /** @description What the task or schedule is for. Exactly one. */
        TaskTarget: {
            /** @enum {string} */
            kind: "component" | "system" | "location" | "vessel";
            /**
             * Format: uuid
             * @description Required unless the target is the vessel.
             */
            id?: string;
        };
        CalendarRule: {
            /** @enum {string} */
            kind: "elapsed" | "fixedMonthly" | "fixedAnnual";
            /** @description Elapsed rules only. */
            interval?: number | null;
            /**
             * @description Elapsed rules only.
             * @enum {string|null}
             */
            unit?: "day" | "week" | "month" | "year" | null;
            /**
             * Format: date
             * @description Fixed rules only. The first occurrence.
             */
            firstDate?: string | null;
        };
        UsageInterval: {
            quantity: components["schemas"]["QuantityInput"];
            /** @description In storage units. 100 hours is 360000 seconds. */
            interval: number;
        };
        /** @description Task instructions and how often it recurs. Give at least one interval. Whichever is reached first applies. */
        Procedure: {
            title: string;
            description?: string | null;
            calendar?: components["schemas"]["CalendarRule"] | null;
            usage?: components["schemas"]["UsageInterval"] | null;
        };
        DuePoints: {
            /** Format: date */
            date: string | null;
            /** @enum {string} */
            dateQuality: "actual" | "estimated" | "unknown";
            /** Format: uuid */
            meterId: string | null;
            /** @description Cumulative threshold in the meter unit. */
            usage: number | null;
            /** @enum {string} */
            usageQuality: "actual" | "estimated" | "unknown";
            /**
             * Format: date-time
             * @description When the owner chose due now.
             */
            dueNowAt: string | null;
        };
        ServiceReading: {
            /** Format: uuid */
            meterId: string;
            /** @enum {string} */
            quality: "actual" | "estimated" | "unknown";
            unit: string;
            /** @description The number on the counter. */
            physicalReading: number | null;
            /** @description Offset in effect at the time. Null while the reading awaits review on the meter, or once it is discarded. */
            offset: number | null;
            /** @description Physical reading plus offset. Null whenever the offset is. */
            cumulativeReading: number | null;
            /** Format: uuid */
            observationId: string | null;
        };
        ReadingInput: {
            /** Format: uuid */
            meterId: string;
            /** @enum {string} */
            quality: "actual" | "estimated" | "unknown";
            /** @description The number on the counter, in the meter unit. */
            physicalReading?: number | null;
            /**
             * Format: date-time
             * @description When it was read. Required to update the meter.
             */
            observedAt?: string | null;
            /**
             * Format: uuid
             * @description Which counter it came from, if the meter was changed. Null is the original counter.
             */
            offsetId?: string | null;
        };
        System: {
            /**
             * Format: uuid
             * @description Stable ID.
             */
            id: string;
            /** @description Increases on each edit. Send the value you read when editing. */
            revision: number;
            name: string;
            /**
             * Format: uuid
             * @description Parent system.
             */
            parentSystemId: string | null;
        };
        Location: {
            /**
             * Format: uuid
             * @description Stable ID.
             */
            id: string;
            /** @description Increases on each edit. Send the value you read when editing. */
            revision: number;
            name: string;
            /**
             * Format: uuid
             * @description Parent location.
             */
            parentLocationId: string | null;
        };
        Party: {
            /**
             * Format: uuid
             * @description Stable ID.
             */
            id: string;
            /** @description Increases on each edit. Send the value you read when editing. */
            revision: number;
            /** @enum {string} */
            kind: "person" | "organization";
            displayName: string;
        };
        ComponentModel: {
            /**
             * Format: uuid
             * @description Stable ID.
             */
            id: string;
            /** @description Increases on each edit. Send the value you read when editing. */
            revision: number;
            manufacturer: string;
            modelNumber: string;
            /** @description Your label for a variant. Each variant is its own model. */
            variant: string | null;
            /** @description Derived. Linked manuals. */
            manualIds: string[];
            /** @description Derived. Its recommendations. */
            templateIds: string[];
        };
        ComponentInstance: {
            /**
             * Format: uuid
             * @description Stable ID.
             */
            id: string;
            /** @description Increases on each edit. Send the value you read when editing. */
            revision: number;
            displayName: string;
            /**
             * Format: uuid
             * @description Can be set while empty. Use the model change operation after that.
             */
            modelId: string | null;
            /**
             * Format: uuid
             * @description The unit this is physically part of.
             */
            parentComponentId: string | null;
            /**
             * Format: uuid
             * @description Required while installed.
             */
            locationId: string | null;
            /** @description Direct memberships. At least one while installed. */
            systemIds: string[];
            serialNumber: string | null;
            /** Format: date */
            installedOn: string | null;
            /**
             * Format: date
             * @description Set by retirement. Can be corrected on a retired unit.
             */
            removedOn: string | null;
            /**
             * @description Managed by retirement.
             * @enum {string}
             */
            status: "installed" | "retired";
            /**
             * Format: uuid
             * @description Managed. The unit this one replaced.
             */
            replacesId: string | null;
            /** @description Derived from the model. */
            manufacturer: string | null;
            /** @description Derived from the model. */
            modelNumber: string | null;
            /** @description Derived from the model. */
            variant: string | null;
        };
        /** @description A maintenance recommendation of one model. Every installed unit of it gets a schedule. */
        ScheduleTemplate: {
            /**
             * Format: uuid
             * @description Stable ID.
             */
            id: string;
            /** @description Increases on each edit. Send the value you read when editing. */
            revision: number;
            /** Format: uuid */
            modelId: string;
            procedure: components["schemas"]["Procedure"];
            /** @description Derived. */
            sourceDocumentIds: string[];
        };
        Document: {
            /**
             * Format: uuid
             * @description Stable ID.
             */
            id: string;
            /** @description Increases on each edit. Send the value you read when editing. */
            revision: number;
            title: string;
            /** @description For example manual, invoice or report. */
            type: string;
            /** @description Edition printed on the document. */
            documentRevision: string | null;
            /** @enum {string} */
            sourceKind: "upload" | "external";
            /** @description Where an external document is. ShipKeeper never opens it. */
            locator: string | null;
            originalFilename: string | null;
            mediaType: string | null;
            byteLength: number | null;
            /** @description SHA-256 of an upload. */
            contentDigest: string | null;
            /** @description Derived. False when the stored file is missing. Null for external documents. */
            available: boolean | null;
        };
        DocumentLink: {
            /** @enum {string} */
            ownerKind: "model" | "template" | "task";
            /** Format: uuid */
            ownerId: string;
            /** Format: uuid */
            documentId: string;
            /** @description Page or section, for a recommendation. */
            section: string | null;
        };
        Meter: {
            /**
             * Format: uuid
             * @description Stable ID.
             */
            id: string;
            /** @description Increases on each edit. Send the value you read when editing. */
            revision: number;
            displayName: string;
            /**
             * Format: uuid
             * @description The equipment it measures. A component has at most one meter of each quantity, and its schedules and those of its parts use it.
             */
            componentId: string;
            quantity: components["schemas"]["QuantityInput"];
            /**
             * @description signalk is read only.
             * @enum {string}
             */
            sourceMode: "manual" | "signalk" | "signalkWithFallback";
            /** @description Signal K path on this vessel, for connected modes. */
            path: string | null;
            /** @description Readings older than this are stale. Null means no limit. */
            maxAgeSeconds: number | null;
            /**
             * Format: uuid
             * @description Derived.
             */
            currentObservationId: string | null;
            /** @description Derived. Change it with the offset operations. */
            currentOffset: number;
            /** @description Derived. */
            physicalReading: number | null;
            /** @description Derived. Physical reading plus offset. */
            cumulativeReading: number | null;
            /**
             * Format: date-time
             * @description Derived.
             */
            observedAt: string | null;
            /**
             * @description Derived.
             * @enum {string|null}
             */
            source: "manual" | "signalk" | null;
            /**
             * @description Derived.
             * @enum {string}
             */
            freshness: "missing" | "stale" | "current";
            /** @description Derived. A lower reading is waiting for review. */
            reviewPending: boolean;
        };
        MeterObservation: {
            /**
             * Format: uuid
             * @description Stable ID.
             */
            id: string;
            /** Format: uuid */
            meterId: string;
            physicalReading: number;
            /** @enum {string} */
            source: "manual" | "signalk";
            sourcePath: string | null;
            /** Format: date-time */
            observedAt: string;
            /** Format: date-time */
            recordedAt: string;
            recorderId: string | null;
            /** @enum {string} */
            status: "accepted" | "held" | "dismissed";
            /** Format: uuid */
            offsetId: string | null;
            cumulativeReading: number | null;
        };
        MeterOffset: {
            /**
             * Format: uuid
             * @description Stable ID.
             */
            id: string;
            /** Format: uuid */
            meterId: string;
            /** @enum {string} */
            kind: "adjustment" | "reset" | "replacement";
            /** Format: date-time */
            effectiveAt: string;
            reason: string;
            recorderId: string | null;
            /** Format: date-time */
            recordedAt: string;
            previousOffset: number;
            finalCumulative: number | null;
            initialPhysical: number | null;
            offset: number;
        };
        MeterResetInput: {
            /** @enum {string} */
            kind: "reset" | "replacement";
            /** Format: date-time */
            effectiveAt: string;
            /** @description Cumulative usage just before the change. */
            finalCumulative: number;
            /** @description What the counter showed just after it. */
            initialPhysical: number;
        };
        MeterReviewPreview: {
            /** @description On the counter afterwards. */
            physicalReading: number | null;
            /** @description Physical reading plus offset. */
            cumulativeReading: number | null;
            currentOffset: number;
            /** @description The readings waiting now, oldest first. */
            readings: {
                /** Format: uuid */
                observationId: string;
                physicalReading: number;
                /** Format: date-time */
                observedAt: string;
                /**
                 * @description held means it still needs review.
                 * @enum {string}
                 */
                outcome: "accepted" | "dismissed" | "held";
                /** @description Only once accepted. */
                cumulativeReading: number | null;
            }[];
        };
        InitialBaseline: {
            /** @enum {string} */
            choice: "unresolved" | "dueNow" | "baseline";
            /** Format: date-time */
            decidedAt: string | null;
            /** Format: date */
            date: string | null;
            /** @enum {string} */
            dateQuality: "actual" | "estimated" | "unknown";
            /** Format: uuid */
            meterId: string | null;
            cumulativeReading: number | null;
            /** @enum {string} */
            usageQuality: "actual" | "estimated" | "unknown";
        };
        /** @description A past service waiting for a decision. It has no service credit yet. */
        ProposedService: {
            /** @description As it was entered. */
            input: {
                /**
                 * Format: uuid
                 * @description The ID it will have in the history.
                 */
                id: string;
                /** Format: uuid */
                definitionId?: string | null;
                title?: string;
                description?: string | null;
                target?: components["schemas"]["TaskTarget"];
                /** Format: uuid */
                parentTaskId?: string | null;
                /**
                 * @description Kind of task. Null is unclassified.
                 * @enum {string|null}
                 */
                category?: "maintenance" | "repair" | "inspection" | "upgrade" | "administrative" | null;
                /**
                 * @description Consequence of leaving it unresolved. Null is unassessed.
                 * @enum {string|null}
                 */
                severity?: "cosmetic" | "minor" | "major" | "critical" | null;
                /**
                 * @description How urgently to act.
                 * @enum {string}
                 */
                priority?: "low" | "normal" | "high" | "urgent";
                /** Format: uuid */
                assigneeId?: string | null;
                notes?: string | null;
                /** Format: date */
                fixedDate?: string | null;
                completion: components["schemas"]["CompletionInput"];
            };
            /** @description Who entered it. */
            recorderId: string | null;
            /** @description What will be recorded. */
            details: {
                /** Format: date */
                serviceDate: string | null;
                /** @enum {string} */
                dateQuality: "actual" | "estimated" | "unknown";
                reading: components["schemas"]["ServiceReading"] | null;
                /** Format: uuid */
                performerId: string | null;
                notes: string | null;
                cost: string | null;
                currency: string | null;
            };
            /**
             * Format: date
             * @description The fixed occurrence it satisfies.
             */
            fixedDate: string | null;
        };
        ScheduleConflict: {
            /**
             * Format: uuid
             * @description The outstanding task affected.
             */
            taskId: string;
            taskRevision: number;
            /** @enum {string} */
            cause: "backfill" | "correction" | "deletion" | "undo";
            /**
             * Format: uuid
             * @description The corrected service, or after an undo the later one that already covers this task.
             */
            serviceTaskId: string | null;
            proposedService: components["schemas"]["ProposedService"] | null;
            currentDue: components["schemas"]["DuePoints"];
            proposedDue: components["schemas"]["DuePoints"];
            /** Format: date-time */
            detectedAt: string;
        };
        ScheduleState: {
            initial: components["schemas"]["InitialBaseline"];
            /** Format: uuid */
            calendarServiceId: string | null;
            /** Format: uuid */
            usageServiceId: string | null;
            /** Format: date */
            nextFixedDate: string | null;
            /** Format: date */
            calendarAfterSkip: string | null;
            usageAfterSkip: number | null;
            /** Format: uuid */
            openOccurrenceId: string | null;
            conflict: components["schemas"]["ScheduleConflict"] | null;
        };
        /** @description A schedule: a recurring task for one target. Schedules from a model keep its procedure. */
        TaskDefinition: {
            /**
             * Format: uuid
             * @description Stable ID.
             */
            id: string;
            /** @description Increases on each edit. Send the value you read when editing. */
            revision: number;
            target: components["schemas"]["TaskTarget"];
            /**
             * Format: uuid
             * @description Managed. Set when the schedule comes from a model.
             */
            templateId: string | null;
            ownProcedure: components["schemas"]["Procedure"] | null;
            procedure: components["schemas"]["Procedure"];
            /**
             * Format: uuid
             * @description The meter for a usage interval.
             */
            meterId: string | null;
            /** @description Create the task this many days early. */
            calendarLeadDays: number;
            /** @description Create the task this much usage early. */
            usageLead: number;
            /**
             * @description Kind of task. Null is unclassified.
             * @enum {string|null}
             */
            category: "maintenance" | "repair" | "inspection" | "upgrade" | "administrative" | null;
            /**
             * @description Consequence of leaving it unresolved. Null is unassessed.
             * @enum {string|null}
             */
            severity: "cosmetic" | "minor" | "major" | "critical" | null;
            /**
             * @description How urgently to act.
             * @enum {string}
             */
            priority: "low" | "normal" | "high" | "urgent";
            /**
             * @description Managed.
             * @enum {string}
             */
            status: "active" | "suspended" | "retired";
            schedule: components["schemas"]["ScheduleState"];
        };
        CompletionDetails: {
            /** Format: date */
            serviceDate: string | null;
            /** @enum {string} */
            dateQuality: "actual" | "estimated" | "unknown";
            reading: components["schemas"]["ServiceReading"] | null;
            /**
             * Format: uuid
             * @description Who did the task.
             */
            performerId: string | null;
            /** Format: date-time */
            recordedAt: string;
            /** @description Signed-in user who entered it. */
            recorderId: string | null;
            notes: string | null;
            /** @description Exact decimal text. */
            cost: string | null;
            currency: string | null;
            missedCount: number | null;
            /**
             * Format: date
             * @description The fixed occurrence this satisfied.
             */
            fixedDate: string | null;
        };
        CancellationDetails: {
            reason: string | null;
            /** @enum {string} */
            action: "skip" | "suspend" | "retirement" | "obsolete" | "oneOff";
            /** Format: date-time */
            canceledAt: string;
            before: components["schemas"]["DuePoints"] | null;
            after: components["schemas"]["DuePoints"] | null;
        };
        TaskDeadline: {
            /** Format: date */
            date?: string | null;
            /** Format: uuid */
            meterId?: string | null;
            /** @description Cumulative usage in the meter unit. */
            usage?: number | null;
            /** @description Input only. The number on the counter in use now, instead of usage. */
            physicalUsage?: number | null;
            /** @enum {string} */
            dateQuality?: "actual" | "estimated" | "unknown";
            /** @enum {string} */
            usageQuality?: "actual" | "estimated" | "unknown";
            /** Format: date-time */
            dueNowAt?: string | null;
        };
        TaskInstance: {
            /**
             * Format: uuid
             * @description Stable ID.
             */
            id: string;
            /** @description Increases on each edit. Send the value you read when editing. */
            revision: number;
            title: string;
            description: string | null;
            target: components["schemas"]["TaskTarget"];
            /**
             * Format: uuid
             * @description Managed. The schedule this task belongs to.
             */
            definitionId: string | null;
            /**
             * Format: uuid
             * @description Managed.
             */
            occurrenceId: string | null;
            /**
             * Format: uuid
             * @description The job this is a step of.
             */
            parentTaskId: string | null;
            /**
             * Format: uuid
             * @description Managed. The earlier attempt.
             */
            followUpOfTaskId: string | null;
            /**
             * @description Managed. Use the task operations.
             * @enum {string}
             */
            state: "pending" | "returned" | "completed" | "canceled";
            /**
             * @description Kind of task. Null is unclassified.
             * @enum {string|null}
             */
            category: "maintenance" | "repair" | "inspection" | "upgrade" | "administrative" | null;
            /**
             * @description Consequence of leaving it unresolved. Null is unassessed.
             * @enum {string|null}
             */
            severity: "cosmetic" | "minor" | "major" | "critical" | null;
            /**
             * @description How urgently to act.
             * @enum {string}
             */
            priority: "low" | "normal" | "high" | "urgent";
            /**
             * Format: uuid
             * @description Who is responsible.
             */
            assigneeId: string | null;
            notes: string | null;
            due: components["schemas"]["TaskDeadline"] | null;
            /** @description Managed. Entered directly as a past service. */
            backfilled: boolean;
            completion: components["schemas"]["CompletionDetails"] | null;
            cancellation: components["schemas"]["CancellationDetails"] | null;
            /** @description Derived. Every linked document. */
            documentIds: string[];
            /** @description Derived. Those linked as evidence of the completion. Undoing it removes these links and keeps the others. */
            evidenceIds: string[];
            /** @description Derived. */
            childCount: number;
            /** @description Derived. */
            completedChildCount: number;
            /** @description Derived. */
            canceledChildCount: number;
        };
        CompletionInput: {
            /**
             * Format: date
             * @description Required unless the date is unknown.
             */
            serviceDate?: string | null;
            /**
             * @description Never guess. Use unknown if the evidence gives no date.
             * @enum {string}
             */
            dateQuality: "actual" | "estimated" | "unknown";
            /**
             * Format: uuid
             * @description An existing accepted reading, instead of reading.
             */
            observationId?: string | null;
            /** @description The cumulative usage you showed with that reading. Refused if the offset has changed since. */
            observationTotal?: number;
            reading?: components["schemas"]["ReadingInput"] | null;
            /** Format: uuid */
            performerId?: string | null;
            notes?: string | null;
            /** @description Decimal text such as 250.00. Zero means free. Omit if unknown. */
            cost?: string | null;
            /** @description ISO 4217 code. Required with a cost. */
            currency?: string | null;
            /** @description Evidence to link. */
            documentIds?: string[];
            /** @description Also record the reading on the meter. Only for today's actual reading. */
            updateCurrentMeter?: boolean;
        };
        DueEvaluation: {
            /** @enum {string} */
            dateStatus: "notApplicable" | "unknown" | "upcoming" | "due" | "overdue";
            /** @enum {string} */
            usageStatus: "notApplicable" | "unknown" | "stale" | "upcoming" | "due" | "overdue";
            /** @enum {string} */
            status: "overdue" | "due" | "uncertain" | "upcoming" | "undated";
            /** @description Usage left in the meter unit. Negative is overdue. */
            remainingUsage: number | null;
            /** @description Reading on the physical counter when due. Null outside its range. */
            physicalDue: number | null;
            /**
             * Format: date-time
             * @description When the meter was last read.
             */
            observedAt: string | null;
            /** @description The reading is older than the meter allows. */
            stale: boolean;
            /** @description Further fixed dates that have passed. */
            missedCount: number;
        };
        Forecast: {
            /** @enum {string} */
            dateStatus: "notApplicable" | "unknown" | "upcoming" | "due" | "overdue";
            /** @enum {string} */
            usageStatus: "notApplicable" | "unknown" | "stale" | "upcoming" | "due" | "overdue";
            /** @enum {string} */
            status: "overdue" | "due" | "uncertain" | "upcoming" | "undated";
            /** @description Usage left in the meter unit. Negative is overdue. */
            remainingUsage: number | null;
            /** @description Reading on the physical counter when due. Null outside its range. */
            physicalDue: number | null;
            /**
             * Format: date-time
             * @description When the meter was last read.
             */
            observedAt: string | null;
            /** @description The reading is older than the meter allows. */
            stale: boolean;
            /** @description Further fixed dates that have passed. */
            missedCount: number;
            /** Format: uuid */
            definitionId: string;
            /** Format: uuid */
            occurrenceId: string | null;
            /** Format: uuid */
            taskId: string | null;
            /** Format: date-time */
            evaluatedAt: string;
            due: components["schemas"]["DuePoints"];
            /** @description Why the forecast is incomplete. */
            reasons: ("missingCalendarBaseline" | "missingUsageBaseline" | "latestServiceHasNoReading" | "serviceReadingUnderReview" | "serviceReadingDismissed" | "ambiguousServiceOrder" | "missingMeterBinding" | "missingReading" | "staleReading" | "meterUnderReview" | "conflictUnresolved" | "suspended" | "retired" | "generationDisabled")[];
        };
        UpcomingItem: {
            forecast: components["schemas"]["Forecast"];
            procedure: components["schemas"]["Procedure"];
            target: components["schemas"]["TaskTarget"];
            targetName: string;
            /** @enum {string|null} */
            taskState: "pending" | "returned" | null;
        };
        TaskItem: {
            task: components["schemas"]["TaskInstance"];
            targetName: string;
            evaluation: components["schemas"]["DueEvaluation"];
            /** @description False for a job shown only to give a match its context. */
            matches: boolean;
        };
        TaskPage: {
            items: components["schemas"]["TaskItem"][];
            /** @description Matching records on all pages. */
            total: number;
            page: number;
            pageSize: number;
            /** Format: date-time */
            evaluatedAt: string;
        };
        CanceledItem: {
            task: components["schemas"]["TaskInstance"];
            targetName: string;
        };
        CanceledPage: {
            items: components["schemas"]["CanceledItem"][];
            /** @description Matching records on all pages. */
            total: number;
            page: number;
            pageSize: number;
        };
        HistoryItem: {
            task: components["schemas"]["TaskInstance"];
            targetName: string;
        };
        HistoryPage: {
            items: components["schemas"]["HistoryItem"][];
            /** @description Matching records on all pages. */
            total: number;
            page: number;
            pageSize: number;
            /** @description Matching services without a date. */
            undated: number;
            /** @description Totals by currency for all matches. */
            costs: {
                [key: string]: string;
            };
            /** @description Matches with no recorded cost. */
            missingCosts: number;
        };
        ComponentPage: {
            items: components["schemas"]["ComponentInstance"][];
            /** @description Matching records on all pages. */
            total: number;
            page: number;
            pageSize: number;
        };
        MaintenanceSummary: {
            /** Format: uuid */
            componentId: string;
            overdue: number;
            due: number;
            critical: number;
            uncertain: number;
        };
        Dashboard: {
            /** Format: date-time */
            evaluatedAt: string;
            /** Format: date */
            vesselDate: string;
            outstanding: number;
            overdue: {
                total: number;
                items: components["schemas"]["TaskItem"][];
            };
            due: {
                total: number;
                items: components["schemas"]["TaskItem"][];
            };
            critical: {
                total: number;
                items: components["schemas"]["TaskItem"][];
            };
            upcoming: {
                total: number;
                items: components["schemas"]["UpcomingItem"][];
            };
            dueWithoutTask: {
                total: number;
                items: components["schemas"]["UpcomingItem"][];
            };
            uncertain: {
                total: number;
                items: components["schemas"]["UpcomingItem"][];
            };
            /** @description Schedules waiting for review. */
            conflicts: string[];
            recent: {
                total: number;
                items: components["schemas"]["HistoryItem"][];
            };
            meters: components["schemas"]["Meter"][];
            /** @description Nothing has been set up yet. */
            empty: boolean;
        };
        OutstandingTask: {
            /** Format: uuid */
            taskId: string;
            revision: number;
            title: string;
            /** @enum {string} */
            state: "pending" | "returned";
            target: components["schemas"]["TaskTarget"];
            /** Format: uuid */
            definitionId: string | null;
            /** Format: uuid */
            assigneeId: string | null;
            notes: string | null;
            due: components["schemas"]["DuePoints"] | null;
        };
        ProcedureImpact: {
            /** Format: uuid */
            definitionId: string;
            target: components["schemas"]["TaskTarget"];
            currentProcedure: components["schemas"]["Procedure"];
            currentDue: components["schemas"]["DuePoints"];
            proposedDue: components["schemas"]["DuePoints"];
            /** @description Whether it is due now, under the current terms. */
            isDue: boolean;
            /** @description Whether it would be due now, under the new terms. */
            wouldBeDue: boolean;
            losesMeter: boolean;
            task: components["schemas"]["OutstandingTask"] | null;
        };
        ModelChangeReview: {
            /** Format: uuid */
            componentId: string;
            revision: number;
            retiring: {
                /** Format: uuid */
                definitionId: string;
                procedure: components["schemas"]["Procedure"];
                /** Format: date */
                serviceDate: string | null;
                cumulativeReading: number | null;
                /**
                 * Format: uuid
                 * @description The meter that reading is from.
                 */
                meterId: string | null;
                task: components["schemas"]["OutstandingTask"] | null;
                /** @description What a match with each incoming recommendation would carry over, and when that would next be due. */
                matches: {
                    /** Format: uuid */
                    templateId: string;
                    /**
                     * Format: date
                     * @description Starting date it would carry over.
                     */
                    date: string | null;
                    /** @enum {string} */
                    dateQuality: "actual" | "estimated" | "unknown";
                    /** @description Starting usage it would carry over. */
                    cumulativeReading: number | null;
                    /** @enum {string} */
                    usageQuality: "actual" | "estimated" | "unknown";
                    due: components["schemas"]["DuePoints"];
                }[];
            }[];
            /** @description due applies without a match. */
            incoming: {
                /** Format: uuid */
                templateId: string;
                procedure: components["schemas"]["Procedure"];
                /**
                 * Format: uuid
                 * @description The schedule this unit had for it before, which resumes with its history.
                 */
                reactivates: string | null;
                /**
                 * @description A schedule that resumes stays suspended if it was, and creates no tasks until it is resumed.
                 * @enum {string}
                 */
                status: "active" | "suspended";
                due: components["schemas"]["DuePoints"];
            }[];
        };
        TemplateRemovalReview: {
            revision: number;
            definitions: string[];
            tasks: components["schemas"]["OutstandingTask"][];
        };
        RetirementReview: {
            component: components["schemas"]["ComponentInstance"];
            descendants: components["schemas"]["ComponentInstance"][];
            tasks: components["schemas"]["OutstandingTask"][];
            schedules: {
                /** Format: uuid */
                definitionId: string;
                /** Format: uuid */
                componentId: string;
                title: string;
            }[];
        };
        RetirementResult: {
            retired: string[];
            /** Format: uuid */
            replacementId: string | null;
            units: components["schemas"]["ResourceVersion"][];
            /** @description The resulting assemblies, in a preview. */
            components?: components["schemas"]["ComponentInstance"][];
        };
        ReplacementUnit: {
            /** Format: uuid */
            id?: string;
            displayName?: string;
            /** Format: uuid */
            modelId?: string | null;
            serialNumber?: string | null;
            /** Format: date */
            installedOn?: string | null;
            /** Format: uuid */
            locationId?: string;
            systemIds?: string[];
        };
        ExportRequest: {
            /** @enum {string} */
            format: "csv" | "pdf";
            /**
             * @description All history, everything matching filters, or the listed services.
             * @enum {string}
             */
            scope: "all" | "filtered" | "selected";
            filters?: components["schemas"]["HistoryFilters"];
            /** @description Required for selected, and only then. */
            taskIds?: string[];
            /** @description Package the report with supporting documents in a ZIP. */
            archive?: boolean;
            /** @description Documents to name in the report, and to include in an archive. Omit for all, or send an empty list for none. */
            documentIds?: string[];
            /** @description From the preview. Refused with servicesOutdated if the services have changed since. */
            servicesVersion?: string;
            exclude?: ("costs" | "notes" | "assignees" | "performers")[];
        };
        /** @description The same filters as the history. Null selects records without a value. Required for filtered, and only then. */
        HistoryFilters: {
            /** Format: uuid */
            componentId?: string;
            includeSubcomponents?: boolean;
            /**
             * @description Kind of task. Null is unclassified.
             * @enum {string|null}
             */
            category?: "maintenance" | "repair" | "inspection" | "upgrade" | "administrative" | null;
            /** Format: uuid */
            assigneeId?: string | null;
            /** Format: uuid */
            performerId?: string | null;
            search?: string;
            /** Format: date */
            from?: string;
            /** Format: date */
            through?: string;
            includeUndated?: boolean;
        };
        ExportPreview: {
            /** @description Services in the export. */
            total: number;
            /** @description Send it with the export, so the file covers exactly these services. */
            servicesVersion: string;
            costs?: {
                [key: string]: string;
            };
            missingCosts?: number;
            documents: {
                /** Format: uuid */
                documentId: string;
                title: string;
                type: string;
                /** @enum {string} */
                sourceKind: "upload" | "external";
                locator: string | null;
                originalFilename: string | null;
                byteLength: number | null;
                /** @description The file can be included. */
                available: boolean;
                serviceIds: string[];
            }[];
        };
        GenerationSettings: {
            revision: number;
            /** Format: uuid */
            installationId: string;
            /** @description Automatic task generation. */
            enabled: boolean;
            /** @description Days to keep run summaries. */
            retentionDays: number;
            serverTimeZone: string;
            /** Format: date */
            vesselDate: string;
            nightlyTime: string;
            mcpEnabled: boolean;
        };
        RunDetail: {
            /** Format: uuid */
            definitionId: string;
            /** @enum {string} */
            outcome: "created" | "reactivated" | "reused" | "forecast" | "skipped" | "failed";
            /** Format: uuid */
            taskId: string | null;
            due: components["schemas"]["DuePoints"] | null;
            reasons: string[];
        };
        GenerationRun: {
            /** Format: uuid */
            id: string;
            /** @enum {string} */
            trigger: "enable" | "startup" | "nightly" | "meter" | "manual" | "retry" | "change";
            /** Format: date-time */
            startedAt: string;
            /** Format: date-time */
            finishedAt: string | null;
            /** @enum {string} */
            outcome: "running" | "succeeded" | "partial" | "failed";
            /** Format: uuid */
            originRunId: string | null;
            attempt: number;
            error: string | null;
            createdCount: number;
            reactivatedCount: number;
            reusedCount: number;
            forecastCount: number;
            skippedCount: number;
            failedCount: number;
            details?: components["schemas"]["RunDetail"][];
        };
        GenerationPreview: {
            /** Format: date-time */
            evaluatedAt: string;
            createdCount: number;
            reactivatedCount: number;
            reusedCount: number;
            forecastCount: number;
            skippedCount: number;
            failedCount: number;
            details: components["schemas"]["RunDetail"][];
        };
        GenerationRunPage: {
            items: components["schemas"]["GenerationRun"][];
            /** @description Matching records on all pages. */
            total: number;
            page: number;
            pageSize: number;
        };
        GenerationStatus: {
            settings: components["schemas"]["GenerationSettings"];
            /** Format: date-time */
            lastSuccessAt: string | null;
            failure: {
                /** Format: date-time */
                failedAt: string;
                /** Format: uuid */
                runId: string;
                vesselWide: boolean;
                definitionIds: string[];
                message: string;
            } | null;
            retry: {
                /** Format: uuid */
                originRunId: string;
                attemptsUsed: number;
                /**
                 * Format: date-time
                 * @description Null once automatic retries are used up.
                 */
                nextRetryAt: string | null;
                /** @description From 1 to 3. */
                nextAttempt: number | null;
            } | null;
        };
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    listSystems: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: components["schemas"]["System"];
                    };
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getSystem: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["System"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    putSystem: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description Stable ID.
                     */
                    id?: string;
                    /** @description Omit or send 0 to create. */
                    revision?: number;
                    name?: string;
                    /**
                     * Format: uuid
                     * @description Parent system.
                     */
                    parentSystemId?: string | null;
                };
            };
        };
        responses: {
            /** @description Saved. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The write was refused. Use validateRecord to find out why. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listLocations: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: components["schemas"]["Location"];
                    };
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getLocation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Location"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    putLocation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description Stable ID.
                     */
                    id?: string;
                    /** @description Omit or send 0 to create. */
                    revision?: number;
                    name?: string;
                    /**
                     * Format: uuid
                     * @description Parent location.
                     */
                    parentLocationId?: string | null;
                };
            };
        };
        responses: {
            /** @description Saved. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The write was refused. Use validateRecord to find out why. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listParties: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: components["schemas"]["Party"];
                    };
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getParty: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Party"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    putParty: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description Stable ID.
                     */
                    id?: string;
                    /** @description Omit or send 0 to create. */
                    revision?: number;
                    /** @enum {string} */
                    kind?: "person" | "organization";
                    displayName?: string;
                };
            };
        };
        responses: {
            /** @description Saved. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The write was refused. Use validateRecord to find out why. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listModels: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: components["schemas"]["ComponentModel"];
                    };
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getModel: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ComponentModel"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    putModel: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description Stable ID.
                     */
                    id?: string;
                    /** @description Omit or send 0 to create. */
                    revision?: number;
                    manufacturer?: string;
                    modelNumber?: string;
                    /** @description Your label for a variant. Each variant is its own model. */
                    variant?: string | null;
                    /** @description Derived. Linked manuals. */
                    manualIds?: string[];
                    /** @description Derived. Its recommendations. */
                    templateIds?: string[];
                };
            };
        };
        responses: {
            /** @description Saved. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The write was refused. Use validateRecord to find out why. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listComponents: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: components["schemas"]["ComponentInstance"];
                    };
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getComponent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ComponentInstance"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    putComponent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description Stable ID.
                     */
                    id?: string;
                    /** @description Omit or send 0 to create. */
                    revision?: number;
                    displayName?: string;
                    /**
                     * Format: uuid
                     * @description Can be set while empty. Use the model change operation after that.
                     */
                    modelId?: string | null;
                    /**
                     * Format: uuid
                     * @description The unit this is physically part of.
                     */
                    parentComponentId?: string | null;
                    /**
                     * Format: uuid
                     * @description Required while installed.
                     */
                    locationId?: string | null;
                    /** @description Direct memberships. At least one while installed. */
                    systemIds?: string[];
                    serialNumber?: string | null;
                    /** Format: date */
                    installedOn?: string | null;
                    /**
                     * Format: date
                     * @description Set by retirement. Can be corrected on a retired unit.
                     */
                    removedOn?: string | null;
                    /**
                     * @description Managed by retirement.
                     * @enum {string}
                     */
                    status?: "installed" | "retired";
                    /**
                     * Format: uuid
                     * @description Managed. The unit this one replaced.
                     */
                    replacesId?: string | null;
                    /** @description Derived from the model. */
                    manufacturer?: string | null;
                    /** @description Derived from the model. */
                    modelNumber?: string | null;
                    /** @description Derived from the model. */
                    variant?: string | null;
                };
            };
        };
        responses: {
            /** @description Saved. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The write was refused. Use validateRecord to find out why. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listRecommendations: {
        parameters: {
            query?: {
                modelId?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: components["schemas"]["ScheduleTemplate"];
                    };
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getRecommendation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ScheduleTemplate"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    putRecommendation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description Stable ID.
                     */
                    id?: string;
                    /** @description Omit or send 0 to create. */
                    revision?: number;
                    /** Format: uuid */
                    modelId?: string;
                    procedure?: components["schemas"]["Procedure"];
                    /** @description Derived. */
                    sourceDocumentIds?: string[];
                };
            };
        };
        responses: {
            /** @description Saved. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The write was refused. Use validateRecord to find out why. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listDocuments: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: components["schemas"]["Document"];
                    };
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getDocument: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Document"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    putDocument: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description Stable ID.
                     */
                    id?: string;
                    /** @description Omit or send 0 to create. */
                    revision?: number;
                    title?: string;
                    /** @description For example manual, invoice or report. */
                    type?: string;
                    /** @description Edition printed on the document. */
                    documentRevision?: string | null;
                    /** @enum {string} */
                    sourceKind?: "upload" | "external";
                    /** @description Where an external document is. ShipKeeper never opens it. */
                    locator?: string | null;
                    originalFilename?: string | null;
                    mediaType?: string | null;
                    byteLength?: number | null;
                    /** @description SHA-256 of an upload. */
                    contentDigest?: string | null;
                    /** @description Derived. False when the stored file is missing. Null for external documents. */
                    available?: boolean | null;
                };
            };
        };
        responses: {
            /** @description Saved. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The write was refused. Use validateRecord to find out why. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listMeters: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: components["schemas"]["Meter"];
                    };
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getMeter: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Meter"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    putMeter: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description Stable ID.
                     */
                    id?: string;
                    /** @description Omit or send 0 to create. */
                    revision?: number;
                    displayName?: string;
                    /**
                     * Format: uuid
                     * @description The equipment it measures. A component has at most one meter of each quantity, and its schedules and those of its parts use it.
                     */
                    componentId?: string;
                    quantity?: components["schemas"]["QuantityInput"];
                    /**
                     * @description signalk is read only.
                     * @enum {string}
                     */
                    sourceMode?: "manual" | "signalk" | "signalkWithFallback";
                    /** @description Signal K path on this vessel, for connected modes. */
                    path?: string | null;
                    /** @description Readings older than this are stale. Null means no limit. */
                    maxAgeSeconds?: number | null;
                    /**
                     * Format: uuid
                     * @description Derived.
                     */
                    currentObservationId?: string | null;
                    /** @description Derived. Change it with the offset operations. */
                    currentOffset?: number;
                    /** @description Derived. */
                    physicalReading?: number | null;
                    /** @description Derived. Physical reading plus offset. */
                    cumulativeReading?: number | null;
                    /**
                     * Format: date-time
                     * @description Derived.
                     */
                    observedAt?: string | null;
                    /**
                     * @description Derived.
                     * @enum {string|null}
                     */
                    source?: "manual" | "signalk" | null;
                    /**
                     * @description Derived.
                     * @enum {string}
                     */
                    freshness?: "missing" | "stale" | "current";
                    /** @description Derived. A lower reading is waiting for review. */
                    reviewPending?: boolean;
                };
            };
        };
        responses: {
            /** @description Saved. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The write was refused. Use validateRecord to find out why. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listSchedules: {
        parameters: {
            query?: {
                componentId?: string;
                status?: "active" | "suspended" | "retired";
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: components["schemas"]["TaskDefinition"];
                    };
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getSchedule: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TaskDefinition"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    putSchedule: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description Stable ID.
                     */
                    id?: string;
                    /** @description Omit or send 0 to create. */
                    revision?: number;
                    target?: components["schemas"]["TaskTarget"];
                    /**
                     * Format: uuid
                     * @description Managed. Set when the schedule comes from a model.
                     */
                    templateId?: string | null;
                    ownProcedure?: components["schemas"]["Procedure"] | null;
                    procedure?: components["schemas"]["Procedure"];
                    /**
                     * Format: uuid
                     * @description The meter for a usage interval.
                     */
                    meterId?: string | null;
                    /** @description Create the task this many days early. */
                    calendarLeadDays?: number;
                    /** @description Create the task this much usage early. */
                    usageLead?: number;
                    /**
                     * @description Kind of task. Null is unclassified.
                     * @enum {string|null}
                     */
                    category?: "maintenance" | "repair" | "inspection" | "upgrade" | "administrative" | null;
                    /**
                     * @description Consequence of leaving it unresolved. Null is unassessed.
                     * @enum {string|null}
                     */
                    severity?: "cosmetic" | "minor" | "major" | "critical" | null;
                    /**
                     * @description How urgently to act.
                     * @enum {string}
                     */
                    priority?: "low" | "normal" | "high" | "urgent";
                    /**
                     * @description Managed.
                     * @enum {string}
                     */
                    status?: "active" | "suspended" | "retired";
                    schedule?: components["schemas"]["ScheduleState"];
                };
            };
        };
        responses: {
            /** @description Saved. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The write was refused. Use validateRecord to find out why. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listTasks: {
        parameters: {
            query?: {
                state?: "pending" | "returned" | "completed" | "canceled";
                definitionId?: string;
                parentTaskId?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: components["schemas"]["TaskInstance"];
                    };
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getTask: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TaskInstance"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    putTask: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description Stable ID.
                     */
                    id?: string;
                    /** @description Omit or send 0 to create. */
                    revision?: number;
                    title?: string;
                    description?: string | null;
                    target?: components["schemas"]["TaskTarget"];
                    /**
                     * Format: uuid
                     * @description Managed. The schedule this task belongs to.
                     */
                    definitionId?: string | null;
                    /**
                     * Format: uuid
                     * @description Managed.
                     */
                    occurrenceId?: string | null;
                    /**
                     * Format: uuid
                     * @description The job this is a step of.
                     */
                    parentTaskId?: string | null;
                    /**
                     * Format: uuid
                     * @description Managed. The earlier attempt.
                     */
                    followUpOfTaskId?: string | null;
                    /**
                     * @description Managed. Use the task operations.
                     * @enum {string}
                     */
                    state?: "pending" | "returned" | "completed" | "canceled";
                    /**
                     * @description Kind of task. Null is unclassified.
                     * @enum {string|null}
                     */
                    category?: "maintenance" | "repair" | "inspection" | "upgrade" | "administrative" | null;
                    /**
                     * @description Consequence of leaving it unresolved. Null is unassessed.
                     * @enum {string|null}
                     */
                    severity?: "cosmetic" | "minor" | "major" | "critical" | null;
                    /**
                     * @description How urgently to act.
                     * @enum {string}
                     */
                    priority?: "low" | "normal" | "high" | "urgent";
                    /**
                     * Format: uuid
                     * @description Who is responsible.
                     */
                    assigneeId?: string | null;
                    notes?: string | null;
                    due?: components["schemas"]["TaskDeadline"] | null;
                    /** @description Managed. Entered directly as a past service. */
                    backfilled?: boolean;
                    completion?: components["schemas"]["CompletionDetails"] | null;
                    cancellation?: components["schemas"]["CancellationDetails"] | null;
                    /** @description Derived. Every linked document. */
                    documentIds?: string[];
                    /** @description Derived. Those linked as evidence of the completion. Undoing it removes these links and keeps the others. */
                    evidenceIds?: string[];
                    /** @description Derived. */
                    childCount?: number;
                    /** @description Derived. */
                    completedChildCount?: number;
                    /** @description Derived. */
                    canceledChildCount?: number;
                };
            };
        };
        responses: {
            /** @description Saved. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The write was refused. Use validateRecord to find out why. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getStatus: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        running: boolean;
                        version: string;
                    };
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getDashboard: {
        parameters: {
            query?: {
                /** @description Rows in each section. */
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Dashboard"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    exploreEquipment: {
        parameters: {
            query?: {
                /** @description Includes systems beneath it. */
                systemId?: string;
                /** @description Includes locations beneath it. */
                locationId?: string;
                /** @description A unit and all of its parts. */
                assemblyId?: string;
                /** @description Part of a name, manufacturer, model number, variant or serial number. */
                search?: string;
                /** @description Defaults to installed. */
                status?: "installed" | "retired" | "all";
                /** @description From 1. */
                page?: number;
                pageSize?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ComponentPage"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getMaintenanceSummaries: {
        parameters: {
            query?: {
                /** @description Every unit when left out. */
                componentIds?: string[];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MaintenanceSummary"][];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    reviewModelChange: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                componentId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /** Format: uuid */
                    modelId: string | null;
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ModelChangeReview"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    changeComponentModel: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                componentId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /** @description The revision you read. */
                    expectedRevision: number;
                    /** Format: uuid */
                    modelId: string | null;
                    matches?: {
                        /**
                         * Format: uuid
                         * @description Retiring schedule.
                         */
                        definitionId: string;
                        /**
                         * Format: uuid
                         * @description New recommendation.
                         */
                        templateId: string;
                    }[];
                    /** @description Every outstanding task shown in the review. */
                    tasks?: {
                        /** Format: uuid */
                        taskId: string;
                        revision: number;
                        /** @enum {string} */
                        action: "cancel";
                    }[];
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ResourceVersion"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    reviewRetirement: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                componentId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RetirementReview"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    previewRetirement: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                componentId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /** @description The revision you read. */
                    expectedRevision: number;
                    /**
                     * Format: date
                     * @description Removal date, if known.
                     */
                    removedOn?: string | null;
                    /** @description One entry for each part attached to a unit being retired. A part that moves keeps its own parts. */
                    children?: {
                        /** Format: uuid */
                        componentId: string;
                        revision: number;
                        /** @enum {string} */
                        action: "transfer" | "retire" | "detach";
                    }[];
                    /** @description One entry for each outstanding task on the units being retired. */
                    tasks?: {
                        /** Format: uuid */
                        taskId: string;
                        revision: number;
                        /** @enum {string} */
                        action: "cancel" | "transfer";
                    }[];
                    replacement?: components["schemas"]["ReplacementUnit"];
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RetirementResult"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    retireComponent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                componentId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /** @description The revision you read. */
                    expectedRevision: number;
                    /**
                     * Format: date
                     * @description Removal date, if known.
                     */
                    removedOn?: string | null;
                    /** @description One entry for each part attached to a unit being retired. A part that moves keeps its own parts. */
                    children?: {
                        /** Format: uuid */
                        componentId: string;
                        revision: number;
                        /** @enum {string} */
                        action: "transfer" | "retire" | "detach";
                    }[];
                    /** @description One entry for each outstanding task on the units being retired. */
                    tasks?: {
                        /** Format: uuid */
                        taskId: string;
                        revision: number;
                        /** @enum {string} */
                        action: "cancel" | "transfer";
                    }[];
                    replacement?: components["schemas"]["ReplacementUnit"];
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RetirementResult"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    removeRecord: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                type: "systems" | "locations" | "parties" | "models" | "components" | "documents" | "meters" | "schedules";
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /** @description The revision you read. */
                    expectedRevision: number;
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        removed: boolean;
                    };
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    reviewRecommendationChange: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                templateId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    procedure: components["schemas"]["Procedure"];
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProcedureImpact"][];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    changeRecommendation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                templateId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /** @description The revision you read. */
                    expectedRevision: number;
                    procedure: components["schemas"]["Procedure"];
                    /** @description Every outstanding task shown in the review. */
                    tasks?: {
                        /** Format: uuid */
                        taskId: string;
                        revision: number;
                        /** @enum {string} */
                        action: "apply" | "keep";
                    }[];
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ResourceVersion"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    reviewRecommendationRemoval: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                templateId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TemplateRemovalReview"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    removeRecommendation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                templateId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /** @description The revision you read. */
                    expectedRevision: number;
                    /** @description Every outstanding task shown in the review. */
                    tasks?: {
                        /** Format: uuid */
                        taskId: string;
                        revision: number;
                        /** @enum {string} */
                        action: "cancel";
                    }[];
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        removed: boolean;
                    };
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    reviewScheduleChange: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                definitionId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    procedure: components["schemas"]["Procedure"];
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProcedureImpact"][];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    changeSchedule: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                definitionId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /** @description The revision you read. */
                    expectedRevision: number;
                    procedure: components["schemas"]["Procedure"];
                    /** @description The outstanding task, if there is one. */
                    tasks?: {
                        /** Format: uuid */
                        taskId: string;
                        revision: number;
                        /** @enum {string} */
                        action: "apply" | "keep";
                    }[];
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ResourceVersion"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    setScheduleBaseline: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                definitionId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /** @description The revision you read. */
                    expectedRevision: number;
                    /** @enum {string} */
                    choice: "unresolved" | "dueNow" | "baseline";
                    /**
                     * Format: date
                     * @description Starting date for an elapsed interval.
                     */
                    date?: string | null;
                    /**
                     * @description Defaults to actual.
                     * @enum {string}
                     */
                    dateQuality?: "actual" | "estimated";
                    /** @description Starting cumulative usage in the meter unit. */
                    cumulativeReading?: number | null;
                    /**
                     * @description Defaults to actual.
                     * @enum {string}
                     */
                    usageQuality?: "actual" | "estimated";
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ResourceVersion"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    suspendSchedule: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                definitionId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /** @description The revision you read. */
                    expectedRevision: number;
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ResourceVersion"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    resumeSchedule: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                definitionId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /** @description The revision you read. */
                    expectedRevision: number;
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ResourceVersion"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    createNextOccurrence: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                definitionId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /** Format: uuid */
                    assigneeId?: string | null;
                    notes?: string | null;
                    /**
                     * Format: uuid
                     * @description Add it as a step of this job.
                     */
                    parentTaskId?: string | null;
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        created: boolean;
                        task: components["schemas"]["ResourceVersion"];
                    };
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    resolveScheduleConflict: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                definitionId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /** @description The revision you read. */
                    expectedRevision: number;
                    /** @description Revision of the outstanding task. */
                    taskRevision: number;
                    /** @enum {string} */
                    resolution: "reschedule" | "cancelObsolete" | "completeExisting";
                    reason?: string;
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        task: components["schemas"]["ResourceVersion"];
                        /**
                         * Format: uuid
                         * @description The service record.
                         */
                        serviceTaskId: string | null;
                    };
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getForecast: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                definitionId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Forecast"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listUpcoming: {
        parameters: {
            query?: {
                componentId?: string;
                includeSubcomponents?: boolean;
                status?: "overdue" | "due" | "uncertain" | "upcoming" | "undated";
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UpcomingItem"][];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listReadings: {
        parameters: {
            query?: {
                limit?: number;
            };
            header?: never;
            path: {
                meterId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MeterObservation"][];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    recordReading: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                meterId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /** @description The number on the counter, in the meter unit. Running time is in seconds. */
                    physicalReading: number;
                    /**
                     * Format: date-time
                     * @description When it was read.
                     */
                    observedAt: string;
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        /** Format: uuid */
                        observationId: string;
                        /** @enum {string} */
                        status: "accepted" | "held";
                        /** @description Whether this is now the current reading. */
                        current: boolean;
                        /**
                         * Format: uuid
                         * @description The counter period it belongs to. Null is the original one, or still unknown while it is held.
                         */
                        offsetId: string | null;
                        meter: components["schemas"]["ResourceVersion"];
                    };
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listMeterOffsets: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                meterId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MeterOffset"][];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    adjustMeterOffset: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                meterId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /** @description The revision you read. */
                    expectedRevision: number;
                    /** @description The whole offset, not the change to it. May be negative. */
                    offset: number;
                    reason: string;
                    /**
                     * Format: date-time
                     * @description Defaults to now.
                     */
                    effectiveAt?: string;
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ResourceVersion"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    confirmMeterReset: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                meterId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /** @description The revision you read. */
                    expectedRevision: number;
                    /** @enum {string} */
                    kind: "reset" | "replacement";
                    /** Format: date-time */
                    effectiveAt: string;
                    reason: string;
                    /** @description Cumulative usage just before the change. */
                    finalCumulative: number;
                    /** @description What the counter showed just after it. */
                    initialPhysical: number;
                    /** @description The waiting readings you showed the person. Refused if someone has entered another by hand since. New samples from Signal K do not count. */
                    reviewedIds?: string[];
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ResourceVersion"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    previewMeterReview: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                meterId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /** @description The revision you read. */
                    expectedRevision: number;
                    reset?: components["schemas"]["MeterResetInput"];
                    /** @enum {string} */
                    discard?: "held" | "lastAccepted";
                    /**
                     * Format: uuid
                     * @description Required for lastAccepted: the reading you saw.
                     */
                    observationId?: string;
                    /** @description The waiting readings you showed the person. Refused if someone has entered another by hand since. New samples from Signal K do not count. */
                    reviewedIds?: string[];
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MeterReviewPreview"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    dismissHeldReadings: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                meterId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /** @description The revision you read. */
                    expectedRevision: number;
                    /**
                     * @description Defaults to held.
                     * @enum {string}
                     */
                    discard?: "held" | "lastAccepted";
                    /**
                     * Format: uuid
                     * @description Required for lastAccepted: the reading you saw. Refused if a newer one has arrived.
                     */
                    observationId?: string;
                    /** @description The waiting readings you showed the person. Refused if someone has entered another by hand since. New samples from Signal K do not count. */
                    reviewedIds?: string[];
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ResourceVersion"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listOutstandingTasks: {
        parameters: {
            query?: {
                /** @description Kind of task. */
                category?: "maintenance" | "repair" | "inspection" | "upgrade" | "administrative" | "none";
                /** @description Consequence of leaving it. */
                severity?: "cosmetic" | "minor" | "major" | "critical" | "none";
                priority?: "low" | "normal" | "high" | "urgent";
                /** @description Responsible party. Use none for records without one. */
                assigneeId?: string;
                status?: "overdue" | "due" | "uncertain" | "upcoming" | "undated";
                targetKind?: "component" | "system" | "location" | "vessel";
                /** @description Required with a target kind other than vessel. */
                targetId?: string;
                /** @description Include parts of a component target. */
                includeSubcomponents?: boolean;
                /** @description Defaults to priority, then due status. */
                sort?: "priority" | "due" | "severity";
                /** @description Defaults to hierarchy, which adds parent jobs for context. */
                view?: "hierarchy" | "flat";
                /** @description From 1. */
                page?: number;
                pageSize?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TaskPage"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listCanceledTasks: {
        parameters: {
            query?: {
                /** @description Kind of task. */
                category?: "maintenance" | "repair" | "inspection" | "upgrade" | "administrative" | "none";
                /** @description Consequence of leaving it. */
                severity?: "cosmetic" | "minor" | "major" | "critical" | "none";
                priority?: "low" | "normal" | "high" | "urgent";
                /** @description Responsible party. Use none for records without one. */
                assigneeId?: string;
                targetKind?: "component" | "system" | "location" | "vessel";
                /** @description Required with a target kind other than vessel. */
                targetId?: string;
                /** @description Include parts of a component target. */
                includeSubcomponents?: boolean;
                /** @description Part of a title, reason or target name. */
                search?: string;
                /** @description From 1. */
                page?: number;
                pageSize?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CanceledPage"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getTaskItem: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                taskId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TaskItem"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    completeTask: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                taskId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /** @description The revision you read. */
                    expectedRevision: number;
                    completion: components["schemas"]["CompletionInput"];
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        task: components["schemas"]["ResourceVersion"];
                        /** @description The meter update, if one was asked for. */
                        observation: {
                            /** Format: uuid */
                            observationId: string;
                            /** @enum {string} */
                            status: "accepted" | "held";
                            current: boolean;
                        } | null;
                    };
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    cancelTask: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                taskId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /** @description The revision you read. */
                    expectedRevision: number;
                    /** @enum {string} */
                    action?: "skip" | "suspend";
                    reason?: string | null;
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ResourceVersion"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    returnTaskToForecast: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                taskId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /** @description The revision you read. */
                    expectedRevision: number;
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ResourceVersion"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    createFollowUp: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                taskId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /**
                     * Format: uuid
                     * @description Choose it yourself so a retry finds the same record.
                     */
                    id?: string;
                    title: string;
                    description?: string | null;
                    target?: components["schemas"]["TaskTarget"];
                    /** Format: uuid */
                    parentTaskId?: string | null;
                    /** @enum {string|null} */
                    category?: "maintenance" | "repair" | "inspection" | "upgrade" | "administrative" | null;
                    /** @enum {string|null} */
                    severity?: "cosmetic" | "minor" | "major" | "critical" | null;
                    /** @enum {string} */
                    priority?: "low" | "normal" | "high" | "urgent";
                    /** Format: uuid */
                    assigneeId?: string | null;
                    notes?: string | null;
                    due?: components["schemas"]["TaskDeadline"] | null;
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ResourceVersion"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listServiceHistory: {
        parameters: {
            query?: {
                /** @description Scope to one unit. */
                componentId?: string;
                /** @description Include its current parts. */
                includeSubcomponents?: boolean;
                /** @description Kind of task. */
                category?: "maintenance" | "repair" | "inspection" | "upgrade" | "administrative" | "none";
                /** @description Responsible party. Use none for records without one. */
                assigneeId?: string;
                /** @description Party that did the task. Use none for records without one. */
                performerId?: string;
                /** @description Part of a title or target name. */
                search?: string;
                /** @description First service date, inclusive. */
                from?: string;
                /** @description Last service date, inclusive. */
                through?: string;
                /** @description With a date range, also include services without a date. */
                includeUndated?: boolean;
                /** @description By service date, or newest entry first. */
                sort?: "service" | "recorded";
                /** @description From 1. */
                page?: number;
                pageSize?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HistoryPage"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    recordService: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /**
                     * Format: uuid
                     * @description Choose it yourself so a retry finds the same record.
                     */
                    id?: string;
                    title?: string;
                    description?: string | null;
                    target?: components["schemas"]["TaskTarget"];
                    /** Format: uuid */
                    parentTaskId?: string | null;
                    /** @enum {string|null} */
                    category?: "maintenance" | "repair" | "inspection" | "upgrade" | "administrative" | null;
                    /** @enum {string|null} */
                    severity?: "cosmetic" | "minor" | "major" | "critical" | null;
                    /** @enum {string} */
                    priority?: "low" | "normal" | "high" | "urgent";
                    /** Format: uuid */
                    assigneeId?: string | null;
                    notes?: string | null;
                    /**
                     * Format: uuid
                     * @description Schedule that gets the service credit.
                     */
                    definitionId?: string | null;
                    /**
                     * Format: date
                     * @description The fixed occurrence it satisfied, if not the next one.
                     */
                    fixedDate?: string | null;
                    completion: components["schemas"]["CompletionInput"];
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        /** @enum {string} */
                        outcome: "recorded" | "reviewRequired";
                        task?: components["schemas"]["ResourceVersion"];
                        /** Format: uuid */
                        definitionId?: string;
                        /**
                         * Format: uuid
                         * @description The outstanding task affected.
                         */
                        taskId?: string;
                    };
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    correctService: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                taskId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /** @description The revision you read. */
                    expectedRevision: number;
                    /** Format: date */
                    serviceDate?: string | null;
                    /** @enum {string} */
                    dateQuality?: "actual" | "estimated" | "unknown";
                    /** Format: uuid */
                    observationId?: string | null;
                    reading?: components["schemas"]["ReadingInput"] | null;
                    /** Format: uuid */
                    performerId?: string | null;
                    notes?: string | null;
                    cost?: string | null;
                    currency?: string | null;
                    /** @description Replaces the linked evidence. */
                    documentIds?: string[];
                    /**
                     * Format: date
                     * @description For a past service on a fixed schedule: the date it satisfied, or null for none.
                     */
                    fixedDate?: string | null;
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ResourceVersion"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    undoCompletion: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                taskId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /** @description The revision you read. */
                    expectedRevision: number;
                    /** @description The next occurrence, if it already exists and should be canceled. */
                    successor?: {
                        /** Format: uuid */
                        taskId: string;
                        revision: number;
                    };
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ResourceVersion"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    deleteServiceEntry: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                taskId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /** @description The revision you read. */
                    expectedRevision: number;
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        removed: boolean;
                    };
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listDocumentLinks: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                ownerKind: "model" | "template" | "task";
                ownerId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DocumentLink"][];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    linkDocument: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                ownerKind: "model" | "template" | "task";
                ownerId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /** Format: uuid */
                    documentId: string;
                    /** @description Page or section. Recommendations only. */
                    section?: string | null;
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        linked: boolean;
                    };
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    unlinkDocument: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                ownerKind: "model" | "template" | "task";
                ownerId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * Format: uuid
                     * @description New for each intent. Send the same one again to retry safely.
                     */
                    requestId: string;
                    /** Format: uuid */
                    documentId: string;
                    section?: string | null;
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        linked: boolean;
                    };
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    downloadDocument: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                documentId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/octet-stream": string;
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    uploadDocument: {
        parameters: {
            query: {
                title: string;
                /** @description For example manual, invoice or report. */
                type: string;
                originalFilename: string;
                /** @description For example application/pdf. */
                mediaType: string;
                /** @description Edition printed on the document. */
                documentRevision?: string;
            };
            header?: never;
            path: {
                documentId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/octet-stream": string;
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Document"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    previewHistoryExport: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    export: components["schemas"]["ExportRequest"];
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ExportPreview"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    exportHistory: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    export: components["schemas"]["ExportRequest"];
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "text/csv": string;
                    "application/pdf": string;
                    "application/zip": string;
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getGenerationStatus: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GenerationStatus"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    updateGenerationSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /** @description The revision you read. */
                    expectedRevision: number;
                    enabled?: boolean;
                    /** @description Days to keep run summaries. */
                    retentionDays?: number;
                    mcpEnabled?: boolean;
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        settings: components["schemas"]["GenerationSettings"];
                        run: components["schemas"]["GenerationRun"] | null;
                    };
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    previewGeneration: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GenerationPreview"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    runGeneration: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GenerationRun"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listGenerationRuns: {
        parameters: {
            query?: {
                /** @description From 1. */
                page?: number;
                pageSize?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GenerationRunPage"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getGenerationRun: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                runId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GenerationRun"];
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    validateRecord: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                collection: "shipkeeperSystems" | "shipkeeperLocations" | "shipkeeperParties" | "shipkeeperModels" | "shipkeeperComponents" | "shipkeeperTemplates" | "shipkeeperDocuments" | "shipkeeperMeters" | "shipkeeperDefinitions" | "shipkeeperTasks";
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    record: {
                        [key: string]: unknown;
                    };
                };
            };
        };
        responses: {
            /** @description Success. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        valid: boolean;
                        error: components["schemas"]["Error"] | null;
                    };
                };
            };
            /** @description The request is not valid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Sign in first. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description You do not have permission. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description A record does not exist. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The request conflicts with the current state. Refresh and review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
}
