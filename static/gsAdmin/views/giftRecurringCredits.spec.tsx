import {UserFixture} from 'sentry-fixture/user';

import {render, screen, userEvent, waitFor} from 'sentry-test/reactTestingLibrary';

import {addErrorMessage} from 'sentry/actionCreators/indicator';
import {ConfigStore} from 'sentry/stores/configStore';

import {GiftRecurringCredits} from 'admin/views/giftRecurringCredits';

jest.mock('sentry/actionCreators/indicator');

describe('GiftRecurringCredits', () => {
  beforeEach(() => {
    ConfigStore.set(
      'user',
      UserFixture({isSuperuser: true, permissions: new Set(['billing.admin'])})
    );
    ConfigStore.set('cells', [
      {name: 'us', locality_url: 'https://us.test/api/0/'},
      {name: 'eu', locality_url: 'https://eu.test/api/0/'},
    ]);
    MockApiClient.addMockResponse({
      url: '/billing-config/',
      body: {
        category_info: {
          '1': {
            api_name: 'errors',
            billed_category: 1,
            display_name: 'Errors',
            name: 'errors',
            name_singular: 'error',
            order: 1,
            product_name: 'Error Tracking',
            singular: 'error',
            tally_type: 1,
          },
          '7': {
            api_name: 'replays',
            billed_category: 7,
            display_name: 'Replays',
            name: 'replays',
            name_singular: 'replay',
            order: 7,
            product_name: 'Session Replay',
            singular: 'replay',
            tally_type: 1,
          },
          '24': {
            api_name: 'logBytes',
            billed_category: 24,
            display_name: 'Logs',
            name: 'log_bytes',
            name_singular: 'log_byte',
            order: 24,
            product_name: 'Logs',
            singular: 'log byte',
            tally_type: 1,
          },
          '13': {
            api_name: 'monitorSeats',
            billed_category: 13,
            display_name: 'Cron Monitors',
            name: 'monitor_seats',
            name_singular: 'monitor_seat',
            order: 13,
            product_name: 'Cron Monitoring',
            singular: 'monitor seat',
            tally_type: 1,
          },
        },
        outcomes: {},
        reason_codes: {},
      },
    });
  });

  afterEach(() => {
    MockApiClient.clearMockResponses();
  });

  async function fillRequiredFields() {
    await userEvent.type(screen.getByLabelText(/Amount per billing period/), '5000');
    await userEvent.type(screen.getByLabelText(/Ticket URL/), 'http://t/1');
    await userEvent.type(screen.getByLabelText('Notes:'), 'note');
  }

  it('submits a dry run from textarea tokens, treating numeric tokens as org ids', async () => {
    const postMock = MockApiClient.addMockResponse({
      url: '/_admin/cells/us/gift-recurring-credits/',
      method: 'POST',
      body: {
        results: [
          {
            id: 12345,
            slug: 'acme',
            status: 'dry-run-ok',
            code: null,
            existingGift: true,
            periodStart: '2025-07-01',
            periodEnd: '2025-10-01',
            creditId: null,
          },
          {
            id: null,
            slug: 'beta-org',
            status: 'error',
            code: 'unknown-org',
            existingGift: false,
            periodStart: null,
            periodEnd: null,
            creditId: null,
          },
        ],
      },
    });

    render(<GiftRecurringCredits />);
    await fillRequiredFields();
    await userEvent.type(
      screen.getByLabelText(/Target organizations/),
      '12345, beta-org'
    );

    await userEvent.click(screen.getByRole('button', {name: 'Run Dry Run'}));

    await waitFor(() => expect(postMock).toHaveBeenCalled());
    expect(postMock).toHaveBeenCalledWith(
      '/_admin/cells/us/gift-recurring-credits/',
      expect.objectContaining({
        method: 'POST',
        data: expect.objectContaining({
          orgs: [{id: 12345}, {slug: 'beta-org'}],
          dataCategory: 'replay',
          amount: 5000,
          billingPeriods: 3,
          dryRun: true,
        }),
      })
    );

    // The per-org results render, including the typed error code.
    const results = await screen.findByTestId('results');
    expect(results).toHaveTextContent('dry-run-ok');
    expect(results).toHaveTextContent('unknown-org');
    expect(results).toHaveTextContent('beta-org');

    // The org with an existing gift is flagged, and a summary warns that
    // gifting overwrites rather than stacks.
    expect(screen.getByTestId('existing-gift-warning')).toHaveTextContent(
      '1 of 2 orgs already have an active recurring gift'
    );
  });

  it('merges CSV rows with id precedence and per-row amount overrides', async () => {
    const postMock = MockApiClient.addMockResponse({
      url: '/_admin/cells/us/gift-recurring-credits/',
      method: 'POST',
      body: {results: []},
    });

    render(<GiftRecurringCredits />);
    await fillRequiredFields();

    const csv = ['org_id,org_slug,amount', '987,acme,10000', ',beta-org,', '555,,'].join(
      '\n'
    );
    const file = new File([csv], 'orgs.csv', {type: 'text/csv'});
    // jsdom's File lacks Blob#text().
    Object.defineProperty(file, 'text', {value: () => Promise.resolve(csv)});
    await userEvent.upload(screen.getByLabelText('csv-upload'), file);

    expect(await screen.findByText(/orgs\.csv: 3 orgs/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', {name: 'Run Dry Run'}));

    await waitFor(() => expect(postMock).toHaveBeenCalled());
    expect(postMock).toHaveBeenCalledWith(
      '/_admin/cells/us/gift-recurring-credits/',
      expect.objectContaining({
        data: expect.objectContaining({
          orgs: [{id: 987, slug: 'acme', amount: 10000}, {slug: 'beta-org'}, {id: 555}],
        }),
      })
    );
  });

  it('submits a real gift when dry run is unchecked', async () => {
    const postMock = MockApiClient.addMockResponse({
      url: '/_admin/cells/us/gift-recurring-credits/',
      method: 'POST',
      body: {
        results: [
          {
            id: 1,
            slug: 'acme',
            status: 'created',
            code: null,
            existingGift: false,
            periodStart: '2025-07-01',
            periodEnd: '2025-10-01',
            creditId: 42,
          },
        ],
      },
    });

    render(<GiftRecurringCredits />);
    await fillRequiredFields();
    await userEvent.type(screen.getByLabelText(/Target organizations/), 'acme');
    await userEvent.click(screen.getByLabelText(/Dry run/));

    await userEvent.click(screen.getByRole('button', {name: 'Gift Credits'}));

    await waitFor(() => expect(postMock).toHaveBeenCalled());
    expect(postMock).toHaveBeenCalledWith(
      '/_admin/cells/us/gift-recurring-credits/',
      expect.objectContaining({
        data: expect.objectContaining({dryRun: false, orgs: [{slug: 'acme'}]}),
      })
    );
    expect(await screen.findByTestId('results')).toHaveTextContent('created');
  });

  it('converts byte-category amounts from GB to bytes', async () => {
    const postMock = MockApiClient.addMockResponse({
      url: '/_admin/cells/us/gift-recurring-credits/',
      method: 'POST',
      body: {results: []},
    });

    render(<GiftRecurringCredits />);
    await userEvent.click(screen.getByRole('button', {name: /Data Category/}));
    await userEvent.click(screen.getByRole('option', {name: 'Logs'}));

    expect(screen.getByText('Amount per billing period (GB):')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Amount per billing period/), '5');
    await userEvent.type(screen.getByLabelText(/Ticket URL/), 'http://t/1');
    await userEvent.type(screen.getByLabelText('Notes:'), 'note');
    await userEvent.type(screen.getByLabelText(/Target organizations/), 'acme');

    await userEvent.click(screen.getByRole('button', {name: 'Run Dry Run'}));

    await waitFor(() => expect(postMock).toHaveBeenCalled());
    expect(postMock).toHaveBeenCalledWith(
      '/_admin/cells/us/gift-recurring-credits/',
      expect.objectContaining({
        data: expect.objectContaining({
          dataCategory: 'log_byte',
          amount: 5_000_000_000,
        }),
      })
    );
  });

  it('rejects a CSV without identifier columns', async () => {
    render(<GiftRecurringCredits />);

    const file = new File(['foo,bar\n1,2'], 'bad.csv', {type: 'text/csv'});
    // jsdom's File lacks Blob#text().
    Object.defineProperty(file, 'text', {value: () => Promise.resolve('foo,bar\n1,2')});
    await userEvent.upload(screen.getByLabelText('csv-upload'), file);

    await waitFor(() =>
      expect(addErrorMessage).toHaveBeenCalledWith(
        'CSV must have an org_id and/or org_slug column.'
      )
    );
    expect(screen.queryByText(/bad\.csv/)).not.toBeInTheDocument();
  });

  it('allows submitting without a ticket URL', async () => {
    const postMock = MockApiClient.addMockResponse({
      url: '/_admin/cells/us/gift-recurring-credits/',
      method: 'POST',
      body: {results: []},
    });

    render(<GiftRecurringCredits />);
    await userEvent.type(screen.getByLabelText(/Amount per billing period/), '5000');
    await userEvent.type(screen.getByLabelText('Notes:'), 'note');
    await userEvent.type(screen.getByLabelText(/Target organizations/), 'acme');

    await userEvent.click(screen.getByRole('button', {name: 'Run Dry Run'}));

    await waitFor(() => expect(postMock).toHaveBeenCalled());
    expect(postMock).toHaveBeenCalledWith(
      '/_admin/cells/us/gift-recurring-credits/',
      expect.objectContaining({data: expect.objectContaining({ticketUrl: ''})})
    );
  });

  it('disables submission without billing.admin', async () => {
    ConfigStore.set('user', UserFixture({isSuperuser: true, permissions: new Set()}));

    render(<GiftRecurringCredits />);
    await fillRequiredFields();
    await userEvent.type(screen.getByLabelText(/Target organizations/), 'acme');

    expect(screen.getByText('Requires billing admin permissions.')).toBeInTheDocument();
    expect(screen.getByRole('button', {name: 'Run Dry Run'})).toBeDisabled();
  });

  it('previews the billing period schedule, counting the current period', async () => {
    render(<GiftRecurringCredits />);

    // Default of 3 periods: the current period plus the next two, then a stop.
    const preview = await screen.findByTestId('schedule-preview');
    expect(preview).toHaveTextContent('This billing period');
    expect(preview).toHaveTextContent('starts now, applied immediately');
    expect(preview).toHaveTextContent('Next billing period');
    expect(preview).toHaveTextContent('About 2 months from now');
    expect(preview).toHaveTextContent('Every billing period after these 3 gets nothing');
    // The current period is one of the three, not an extra on top.
    expect(preview).not.toHaveTextContent('About 3 months from now');
  });

  it('shifts the schedule to the next period when the current one is skipped', async () => {
    render(<GiftRecurringCredits />);

    await userEvent.click(screen.getByLabelText(/Skip the current billing period/));

    const preview = screen.getByTestId('schedule-preview');
    // The first gifted period is the next one, not the current in-progress one.
    expect(preview).toHaveTextContent('Next billing period');
    expect(preview).toHaveTextContent('the first gifted period');
    expect(preview).toHaveTextContent('The current billing period is skipped');
    // Nothing is applied to the current period.
    expect(preview).not.toHaveTextContent('This billing period');
    expect(preview).not.toHaveTextContent('starts now, applied immediately');
    // 3 periods, shifted out one month each: next, +2, +3.
    expect(preview).toHaveTextContent('About 3 months from now');
  });

  it('sends skipCurrentPeriod when the box is checked', async () => {
    const postMock = MockApiClient.addMockResponse({
      url: '/_admin/cells/us/gift-recurring-credits/',
      method: 'POST',
      body: {results: []},
    });

    render(<GiftRecurringCredits />);
    await fillRequiredFields();
    await userEvent.type(screen.getByLabelText(/Target organizations/), 'acme');
    await userEvent.click(screen.getByLabelText(/Skip the current billing period/));

    await userEvent.click(screen.getByRole('button', {name: 'Run Dry Run'}));

    await waitFor(() => expect(postMock).toHaveBeenCalled());
    expect(postMock).toHaveBeenCalledWith(
      '/_admin/cells/us/gift-recurring-credits/',
      expect.objectContaining({
        data: expect.objectContaining({skipCurrentPeriod: true}),
      })
    );
  });

  it('lets the billing period field be cleared without inserting a leading zero', async () => {
    render(<GiftRecurringCredits />);

    const periodsInput = screen.getByLabelText<HTMLInputElement>(
      'How many monthly billing periods?'
    );
    await userEvent.clear(periodsInput);

    // Empty stays empty (not coerced to 0), and the preview hides until a value.
    expect(periodsInput).toHaveValue(null);
    expect(screen.queryByTestId('schedule-preview')).not.toBeInTheDocument();

    await userEvent.type(periodsInput, '5');
    expect(periodsInput).toHaveValue(5);
    expect(screen.getByTestId('schedule-preview')).toHaveTextContent(
      'for 5 monthly periods.'
    );
  });

  it('shows a single-period gift as just the current period', async () => {
    render(<GiftRecurringCredits />);

    const periodsInput = screen.getByLabelText('How many monthly billing periods?');
    await userEvent.clear(periodsInput);
    await userEvent.type(periodsInput, '1');

    const preview = screen.getByTestId('schedule-preview');
    expect(preview).toHaveTextContent('This billing period');
    expect(preview).toHaveTextContent('for 1 monthly period.');
    // No future periods when only the current one is gifted.
    expect(preview).not.toHaveTextContent('Next billing period');
    expect(preview).toHaveTextContent('Every billing period after these 1 gets nothing');
  });
});
