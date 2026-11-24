import { submitDonation } from '../api.js';
import { handleForm } from '../components/form.js';

handleForm(document.getElementById('donate-form'), submitDonation, "Thanks! We'll email you about dropping the book off.");
