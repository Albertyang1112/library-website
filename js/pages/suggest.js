import { suggestPurchase } from '../api.js';
import { handleForm } from '../components/form.js';

handleForm(document.getElementById('suggest-form'), suggestPurchase, "Thanks! A librarian will review your suggestion.");
