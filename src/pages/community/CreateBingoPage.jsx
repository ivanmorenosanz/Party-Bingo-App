import CreatePage from '../create/CreatePage';

/**
 * Legacy /create-bingo route wrapper.
 * Renders the unified Creator Studio on the Prediction Market tab.
 */
export default function CreateBingoPage() {
    return <CreatePage defaultTab="market" />;
}
