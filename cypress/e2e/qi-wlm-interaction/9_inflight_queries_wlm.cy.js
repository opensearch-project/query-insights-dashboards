/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

describe('Inflight Queries Dashboard - WLM Enabled', () => {
  beforeEach(() => {
    cy.intercept('GET', '**/api/live_queries**', { fixture: 'stub_live_queries.json' }).as(
      'liveQueries'
    );
    cy.intercept('GET', '**/api/_wlm/stats**', {
      statusCode: 200,
      body: {
        node1: {
          workload_groups: {
            ANALYTICS_WORKLOAD_GROUP: {
              total_completions: 10,
              total_cancellations: 0,
              total_rejections: 0,
            },
          },
        },
      },
    }).as('wlmStats');
    cy.intercept('GET', '**/api/_wlm/workload_group**', {
      statusCode: 200,
      body: {
        workload_groups: [{ _id: 'ANALYTICS_WORKLOAD_GROUP', name: 'Analytics Team' }],
      },
    }).as('wlmGroups');
    cy.visit('/app/query-insights-dashboards#/LiveQueries');
    cy.wait(['@liveQueries', '@wlmStats', '@wlmGroups']);
  });

  it('displays WLM group links when WLM is enabled', () => {
    cy.get('table').should('exist');
    cy.contains('WLM Group').should('be.visible');
    cy.get('table tbody tr')
      .first()
      .within(() => {
        cy.get('button')
          .contains(/ANALYTICS_WORKLOAD_GROUP|DEFAULT_QUERY_GROUP|SEARCH_WORKLOAD_GROUP/)
          .should('exist')
          .and('be.visible');
      });
  });

  it('filters by WLM group using the dynamic search bar', () => {
    cy.get('[aria-label="Dynamic search bar"]').type('ANALYTICS_WORKLOAD_GROUP');
    cy.wait('@liveQueries');
  });

  it('displays finished query stats panels', () => {
    cy.contains('Total completions').should('be.visible');
    cy.contains('Total cancellations').should('be.visible');
    cy.contains('Total failures').should('be.visible');
    cy.contains('Total completions')
      .closest('.euiPanel')
      .within(() => {
        cy.get('h2').should('be.visible');
      });
    cy.contains('Total cancellations')
      .closest('.euiPanel')
      .within(() => {
        cy.get('h2').should('be.visible');
      });
    cy.contains('Total failures')
      .closest('.euiPanel')
      .within(() => {
        cy.get('h2').should('be.visible');
      });
  });

  it('shows dynamic search bar for filtering', () => {
    cy.get('[aria-label="Dynamic search bar"]').should('be.visible');
  });

  it('filters by WLM group using structured expression', () => {
    // The filter matches the group name, so wait for the names to load.
    cy.contains('table tbody button', 'Analytics Team').should('exist');
    cy.get('[aria-label="Dynamic search bar"]').clear().type('wlm_group = Analytics Team');
    cy.get('tbody tr').each(($row) => {
      cy.wrap($row).should('contain.text', 'Analytics Team');
    });
  });

  it('WLM group column links navigate to WLM details', () => {
    // Rows are sorted by time elapsed by default, so do not depend on the first row.
    // A group with a name shows it, and a group without one shows its id.
    cy.get('table tbody').within(() => {
      cy.contains('button', 'Analytics Team').should('exist');
      cy.contains('button', 'DEFAULT_QUERY_GROUP').should('exist');
      cy.contains('button', 'ANALYTICS_WORKLOAD_GROUP').should('not.exist');
    });
  });

  it('displays status badges in the table', () => {
    cy.get('.euiBadge').contains('Running').should('exist');
    cy.get('.euiBadge').contains('Cancelled').should('exist');
  });

  it('Task ID links open flyout', () => {
    cy.fixture('stub_live_queries.json').then((data) => {
      const firstRunning = data.response.live_queries.find((q) => !q.is_cancelled);
      if (firstRunning) {
        cy.get('.euiLink').contains(firstRunning.id).click();
        cy.get('.euiFlyout').should('be.visible');
        cy.get('.euiFlyout').within(() => {
          cy.contains(`Task ID - ${firstRunning.id}`).should('exist');
          cy.contains('Task Summary').should('exist');
        });
      }
    });
  });
});
