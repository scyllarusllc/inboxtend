import { Application, Controller } from '/static/vendor/stimulus/stimulus.js';

class ToastController extends Controller {
  connect() {
    this.element.dataset.toastReady = 'true';
    this.onNotice = event => this.show(event.detail);
    this.element.addEventListener('inboxtend:notice', this.onNotice);
  }

  disconnect() {
    this.element.removeEventListener('inboxtend:notice', this.onNotice);
    delete this.element.dataset.toastReady;
  }

  show({message, error = false}) {
    showNotice(this.element, message, error);
  }
}

const application = Application.start();
application.register('toast', ToastController);
const notice = document.getElementById('notice');
if (notice) notice.dataset.controller = 'toast';
