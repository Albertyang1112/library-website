import { sendContactMessage } from '../api.js';
import { handleForm } from '../components/form.js';

handleForm(document.getElementById('contact-form'), sendContactMessage, "Thanks! We'll reply by email within two business days.");
