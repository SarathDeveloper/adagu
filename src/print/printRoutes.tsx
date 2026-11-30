import { createBrowserRouter } from 'react-router-dom'
import { RouteErrorPage } from '../components/RouteErrorPage'
import {
  DayBookPrintPage,
  GsBatchReceiptPrintPage,
  GsCallListPrintPage,
  GsPassbookPrintPage,
  GsPayoutPrintPage,
  GsReceiptPrintPage,
  GsRefundPrintPage,
  PledgeItemReleasePrintPage,
  PledgeNoticePrintPage,
  PledgePaymentReceiptPrintPage,
  PledgePrintPage,
  PledgeReleasePrintPage,
  SampleAdaguPrintPage,
} from './lazyPrintPages'

/**
 * Routes served by `print.html`.
 *
 * Print documents load in an iframe, and the iframe used to boot the whole
 * application (every page module, the auth session check, and the shop branding
 * provider) just to render one template. That was the dominant cost of opening
 * a preview on a slow machine. These routes are their own entry, so the frame
 * only loads the template it needs.
 *
 * Keep this file free of auth, providers, and app-shell imports: anything
 * imported here also ships in the print bundle.
 */
export const printRouter = createBrowserRouter([
  {
    errorElement: <RouteErrorPage />,
    children: [
      { path: '/print/pledge/:id', element: <PledgePrintPage /> },
      { path: '/print/pledge-release/:id', element: <PledgeReleasePrintPage /> },
      { path: '/print/pledge-payment/:id', element: <PledgePaymentReceiptPrintPage /> },
      { path: '/print/pledge-release-item/:pledgeId/:itemId', element: <PledgeItemReleasePrintPage /> },
      { path: '/print/pledge-notice/:id', element: <PledgeNoticePrintPage /> },
      { path: '/print/sample/:kind', element: <SampleAdaguPrintPage /> },
      { path: '/print/gs-receipt/:id', element: <GsReceiptPrintPage /> },
      { path: '/print/gs-passbook/:id', element: <GsPassbookPrintPage /> },
      { path: '/print/gs-refund/:id', element: <GsRefundPrintPage /> },
      { path: '/print/gs-call-list', element: <GsCallListPrintPage /> },
      { path: '/print/gs-batch-receipt/:id', element: <GsBatchReceiptPrintPage /> },
      { path: '/print/gs-payout/:id', element: <GsPayoutPrintPage /> },
      { path: '/print/day-book/:date', element: <DayBookPrintPage /> },
      {
        // A plain message, not the app's not-found page: that one links into the
        // application, which would navigate this frame away from the document.
        path: '*',
        element: <p style={{ padding: '1rem', fontFamily: 'system-ui, sans-serif' }}>Document not found</p>,
      },
    ],
  },
])
