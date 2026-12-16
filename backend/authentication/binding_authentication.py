import asyncio
import gzip
import os
import secrets
from pathlib import Path, PurePosixPath

import requests
from authlib.integrations.base_client.errors import OAuthError
from dotenv import load_dotenv
from flask import (
    Flask,
    jsonify,
    redirect,
    request,
    send_from_directory,
    session,
    url_for,
)
from authlib.integrations.flask_client import OAuth
from prisma import Prisma
from werkzeug.middleware.proxy_fix import ProxyFix
from backend.database.query import api as database_api
from backend.authentication.payment_Auth import payment_webhook

load_dotenv(Path(__file__).parents[1] / '.env')
FRONTEND_FOLDER = Path(__file__).resolve().parents[2] / 'frontend'


app_environment = os.getenv('APP_ENV', '').strip().lower()
if app_environment not in {'development', 'production'}:
    raise RuntimeError('APP_ENV must be explicitly set to development or production')

email_provider = os.getenv('EMAIL_PROVIDER', 'smtp').strip().lower()
if email_provider not in {'smtp', 'resend'}:
    raise RuntimeError('EMAIL_PROVIDER must be either smtp or resend')

if app_environment == 'production' and 'AUTHLIB_INSECURE_TRANSPORT' in os.environ:
    raise RuntimeError('AUTHLIB_INSECURE_TRANSPORT must not be set in production')

required_environment = ('SESSION_KEY',) + (
    (
        'DOMAIN',
        'FRONTEND_ORIGINS',
        'GOOGLE_CLIENT_ID',
        'GOOGLE_CLIENT_SECRET',
        *(('EMAIL_FROM', 'RESEND_API_KEY') if email_provider == 'resend' else (
            'EMAIL_SMTP_USERNAME',
            'EMAIL_SMTP_PASSWORD',
        )),
    )
    if app_environment == 'production'
    else ()
)
missing_environment = [
    name for name in required_environment if not os.getenv(name)
]
if missing_environment:
    raise RuntimeError(
        'Missing required environment variables: '
        + ', '.join(missing_environment)
    )

if app_environment == 'production':
    placeholder_markers = (
        'replace_with',
        'example.com',
        'your_',
        'changeme',
        'placeholder',
    )
    placeholder_environment = [
        name
        for name in (
            'DOMAIN',
            'SESSION_KEY',
            'GOOGLE_CLIENT_ID',
            'GOOGLE_CLIENT_SECRET',
            *(('EMAIL_FROM', 'RESEND_API_KEY') if email_provider == 'resend' else (
                'EMAIL_SMTP_USERNAME',
                'EMAIL_SMTP_PASSWORD',
            )),
        )
        if any(
            marker in os.environ[name].strip().lower()
            for marker in placeholder_markers
        )
    ]
    if placeholder_environment:
        raise RuntimeError(
            'Replace placeholder production values for: '
            + ', '.join(placeholder_environment)
        )

    frontend_origin = f"https://{os.environ['DOMAIN'].strip().rstrip('/')}"
    configured_origins = {
        origin.strip().rstrip('/').lower()
        for origin in os.environ['FRONTEND_ORIGINS'].split(',')
        if origin.strip()
    }
    if frontend_origin.lower() not in configured_origins:
        raise RuntimeError(
            'FRONTEND_ORIGINS must include the public HTTPS DOMAIN origin'
        )

    xendit_mode = (os.getenv('XENDIT_MODE') or os.getenv('PAYMONGO_MODE') or 'live').strip().lower()
    if xendit_mode not in {'test', 'live'}:
        raise RuntimeError('XENDIT_MODE must be either test or live')
    xendit_mode_key_name = f'XENDIT_{xendit_mode.upper()}_SECRET_KEY'
    xendit_mode_key = os.getenv(xendit_mode_key_name, '').strip()
    xendit_generic_key = os.getenv('XENDIT_SECRET_KEY', '').strip()
    xendit_webhook_name = f'XENDIT_{xendit_mode.upper()}_WEBHOOK_TOKEN'
    xendit_webhook_token = os.getenv(xendit_webhook_name, '').strip() or os.getenv('XENDIT_WEBHOOK_TOKEN', '').strip()
    xendit_configured = bool(xendit_mode_key or xendit_generic_key)
    if xendit_configured:
        expected_xendit_prefix = 'xnd_development_' if xendit_mode == 'test' else 'xnd_production_'
        effective_xendit_key = xendit_mode_key or xendit_generic_key
        xendit_key_label = xendit_mode_key_name if xendit_mode_key else 'XENDIT_SECRET_KEY'
        if (
            (xendit_mode_key and not xendit_mode_key.startswith(expected_xendit_prefix))
            or not effective_xendit_key.startswith(('xnd_development_', 'xnd_production_'))
            or any(marker in effective_xendit_key.lower() for marker in placeholder_markers)
        ):
            raise RuntimeError(f'Invalid payment credentials for: {xendit_key_label}')
        if not xendit_webhook_token:
            raise RuntimeError(
                f'Missing required payment environment variables: {xendit_webhook_name} (or XENDIT_WEBHOOK_TOKEN)'
            )
        if any(marker in xendit_webhook_token.lower() for marker in placeholder_markers):
            raise RuntimeError(f'Invalid payment credentials for: {xendit_webhook_name}')

    payment_mode = os.getenv('PAYMONGO_MODE', 'live').strip().lower()
    if payment_mode not in {'test', 'live'}:
        raise RuntimeError('PAYMONGO_MODE must be either test or live')
    required_payment_environment = (
        f'PAYMONGO_{payment_mode.upper()}_PUBLIC_KEY',
        f'PAYMONGO_{payment_mode.upper()}_SECRET_KEY',
        f'PAYMONGO_{payment_mode.upper()}_WEBHOOK_SECRET',
    )
    paymongo_present = [name for name in required_payment_environment if os.getenv(name)]
    paymongo_configured = False
    if paymongo_present:
        missing_payment_environment = [
            name for name in required_payment_environment if not os.getenv(name)
        ]
        if missing_payment_environment:
            raise RuntimeError(
                'Missing required payment environment variables: '
                + ', '.join(missing_payment_environment)
            )
        expected_payment_prefixes = {
            f'PAYMONGO_{payment_mode.upper()}_PUBLIC_KEY': (f'pk_{payment_mode}_',),
            f'PAYMONGO_{payment_mode.upper()}_SECRET_KEY': (f'sk_{payment_mode}_',),
            f'PAYMONGO_{payment_mode.upper()}_WEBHOOK_SECRET': ('whsk_', 'whsec_'),
        }
        invalid_payment_environment = [
            name
            for name, prefixes in expected_payment_prefixes.items()
            if not os.environ[name].strip().startswith(prefixes)
            or any(
                marker in os.environ[name].strip().lower()
                for marker in placeholder_markers
            )
        ]
        if invalid_payment_environment:
            raise RuntimeError(
                'Invalid payment credentials for: '
                + ', '.join(invalid_payment_environment)
            )
        paymongo_configured = True

    if not xendit_configured and not paymongo_configured:
        raise RuntimeError(
            'Missing required payment environment variables: configure Xendit '
            f'({xendit_mode_key_name} or XENDIT_SECRET_KEY) and/or PayMongo '
            + '(' + ', '.join(required_payment_environment) + ')'
        )

app = Flask(__name__)
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)
app.secret_key = os.getenv('SESSION_KEY')
if (
    app_environment == 'production'
    and len(app.secret_key.encode('utf-8')) < 32
):
    raise RuntimeError('SESSION_KEY must contain at least 32 bytes in production')

app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE='Lax',
    SESSION_COOKIE_SECURE=app_environment == 'production',
    PREFERRED_URL_SCHEME='https' if app_environment == 'production' else 'http',
    MAX_CONTENT_LENGTH=6 * 1024 * 1024,
)
if app_environment == 'production':
    trusted_hosts = {os.environ['DOMAIN'].strip().lower()}
    for vercel_env in ('VERCEL_URL', 'VERCEL_BRANCH_URL', 'VERCEL_PROJECT_PRODUCTION_URL'):
        vercel_host = os.getenv(vercel_env, '').strip().lower()
        if vercel_host:
            trusted_hosts.add(vercel_host.removeprefix('https://').removeprefix('http://').rstrip('/'))
    trusted_hosts.update(
        host.strip().lower()
        for host in os.getenv('ADDITIONAL_TRUSTED_HOSTS', '').split(',')
        if host.strip()
    )
    app.config['TRUSTED_HOSTS'] = sorted(trusted_hosts)
app.register_blueprint(payment_webhook)
app.register_blueprint(database_api)

default_frontend_origins = (
    ''
    if app_environment == 'production'
    else 'http://localhost:5500,http://127.0.0.1:5500'
)
frontend_origins = {
    origin.strip().rstrip('/').lower()
    for origin in os.getenv(
        'FRONTEND_ORIGINS',
        default_frontend_origins,
    ).split(',')
    if origin.strip()
}
if app_environment == 'production':
    for vercel_env in ('VERCEL_URL', 'VERCEL_BRANCH_URL', 'VERCEL_PROJECT_PRODUCTION_URL'):
        vercel_host = os.getenv(vercel_env, '').strip().removeprefix('https://').removeprefix('http://').rstrip('/').lower()
        if vercel_host:
            frontend_origins.add(f'https://{vercel_host}')


@app.after_request
def add_api_cors_headers(response):
    origin = request.headers.get('Origin')
    if origin and origin.strip().rstrip('/').lower() in frontend_origins:
        response.headers['Access-Control-Allow-Origin'] = origin
        response.headers['Access-Control-Allow-Credentials'] = 'true'
        response.headers['Access-Control-Allow-Headers'] = (
            'Content-Type, X-CSRF-Token'
        )
        response.headers['Access-Control-Allow-Methods'] = (
            'GET, POST, PUT, PATCH, DELETE, OPTIONS'
        )
        response.headers.add('Vary', 'Origin')
    response.headers.setdefault('X-Content-Type-Options', 'nosniff')
    response.headers.setdefault('X-Frame-Options', 'SAMEORIGIN')
    response.headers.setdefault('Referrer-Policy', 'strict-origin-when-cross-origin')
    response.headers.setdefault('Permissions-Policy', 'geolocation=(), microphone=(), camera=()')
    response.headers.setdefault(
        'Content-Security-Policy',
        "default-src 'self'; "
        "script-src 'self' 'unsafe-inline'; "
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com; "
        "font-src 'self' data: https://fonts.gstatic.com https://cdnjs.cloudflare.com; "
        "img-src 'self' data: blob: https:; "
        "connect-src 'self' https://api.xendit.co https://checkout.xendit.co https://checkout-staging.xendit.co https://api.paymongo.com https://checkout.paymongo.com; "
        "frame-ancestors 'self'; base-uri 'self'; object-src 'none'",
    )
    is_static_asset = request.path.lower().endswith((
        '.js', '.css', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.woff', '.woff2'
    ))
    if request.path.startswith(('/api/v1/admin', '/api/v1/auth', '/api/v1/customer')) or (
        request.path.startswith(('/owner-admin', '/branch-admin')) and not is_static_asset
    ):
        response.headers['Cache-Control'] = 'no-store, no-cache, must-revalidate, max-age=0'
        response.headers['Pragma'] = 'no-cache'
        response.headers['Expires'] = '0'
    elif is_static_asset and request.path.startswith(('/store-front/', '/owner-admin/', '/branch-admin/', '/shared/', '/assets/')):
        if request.path.lower().endswith(('.js', '.css')):
            response.headers['Cache-Control'] = 'public, max-age=300, stale-while-revalidate=600'
        else:
            response.headers['Cache-Control'] = 'public, max-age=86400'
    if app_environment == 'production':
        response.headers.setdefault(
            'Strict-Transport-Security',
            'max-age=31536000; includeSubDomains',
        )
    if (
        response.status_code == 200
        and 'Content-Encoding' not in response.headers
        and 'gzip' in request.headers.get('Accept-Encoding', '').lower()
        and (response.mimetype or '').lower() in {
            'application/json',
            'text/html',
            'text/css',
            'application/javascript',
            'text/javascript',
            'image/svg+xml',
            'text/plain',
        }
    ):
        response.direct_passthrough = False
        raw_body = response.get_data()
        if 1024 <= len(raw_body) <= 2_097_152:
            compressed = gzip.compress(raw_body, compresslevel=5)
            if len(compressed) < len(raw_body):
                response.set_data(compressed)
                response.headers['Content-Encoding'] = 'gzip'
                response.headers['Content-Length'] = str(len(compressed))
                response.headers.add('Vary', 'Accept-Encoding')
    return response

oauth = OAuth(app)
google = oauth.register(
    name='google',
    client_id=os.getenv('GOOGLE_CLIENT_ID'),
    client_secret=os.getenv('GOOGLE_CLIENT_SECRET'),
    server_metadata_url='https://accounts.google.com/.well-known/openid-configuration',
    client_kwargs={
        'scope': ' '.join([
            'openid',
            'https://www.googleapis.com/auth/userinfo.email',
            'https://www.googleapis.com/auth/userinfo.profile',
            'https://www.googleapis.com/auth/user.addresses.read',
            'https://www.googleapis.com/auth/user.emails.read',
            'https://www.googleapis.com/auth/user.phonenumbers.read',
        ]),
    },
)


@app.errorhandler(OAuthError)
def handle_oauth_error(error):
    app.logger.warning('OAuth flow failed: %s', type(error).__name__)
    return jsonify({'error': 'OAuth authorization failed'}), 400


def _serve_frontend_dir(subdir: str, path: str):
    root = (FRONTEND_FOLDER / subdir).resolve()
    target = (root / path).resolve()
    if target.is_relative_to(root) and target.is_dir():
        index_file = target / 'index.html'
        if index_file.is_file():
            return send_from_directory(root, str(PurePosixPath(path, 'index.html')))
    return send_from_directory(root, path)


@app.route('/store-front/', defaults={'path': 'index.html'})
@app.route('/store-front/<path:path>')
def serve_storefront_assets(path):
    return _serve_frontend_dir('store-front', path)


@app.route('/branch-admin/', defaults={'path': 'index.html'})
@app.route('/branch-admin/<path:path>')
def serve_branch_admin_assets(path):
    return _serve_frontend_dir('branch-admin', path)


@app.route('/owner-admin/', defaults={'path': 'index.html'})
@app.route('/owner-admin/<path:path>')
def serve_owner_admin_assets(path):
    return _serve_frontend_dir('owner-admin', path)


@app.route('/shared/<path:path>')
def serve_shared_assets(path):
    response = _serve_frontend_dir('shared', path)
    if path.endswith(('.js', '.css')):
        response.headers.setdefault('Cache-Control', 'public, max-age=300')
    return response


@app.route('/assets/<path:path>')
def serve_root_assets(path):
    response = _serve_frontend_dir('assets', path)
    response.headers.setdefault('Cache-Control', 'public, max-age=86400')
    return response


@app.route('/')
def homepage():
    return redirect('/store-front/')


@app.route('/healthz')
def healthcheck():
    return jsonify({'status': 'ok'})


@app.route('/favicon.ico')
def favicon():
    logo_path = FRONTEND_FOLDER / 'assets' / 'brand-logo.jpg'
    if logo_path.is_file():
        response = send_from_directory(FRONTEND_FOLDER / 'assets', 'brand-logo.jpg')
        response.headers['Cache-Control'] = 'public, max-age=86400'
        return response
    return '', 204


@app.route('/robots.txt')
def robots_txt():
    return 'User-agent: *\nDisallow: /owner-admin/\nDisallow: /branch-admin/\nAllow: /store-front/\n', 200, {'Content-Type': 'text/plain; charset=utf-8'}


def oauth_redirect_uri(endpoint: str) -> str:
    if app_environment == 'production':
        return url_for(endpoint, _external=True, _scheme='https')
    return url_for(endpoint, _external=True)


def _safe_oauth_next(raw_next: str | None) -> str | None:
    if not raw_next:
        return None
    candidate = str(raw_next).strip()
    if not candidate.startswith("/") or candidate.startswith("//") or "\\" in candidate:
        return None
    return candidate


@app.route('/login/google')
def google_login():
    try:
        next_target = _safe_oauth_next(request.args.get('next'))
        if next_target:
            session['oauth_next'] = next_target
        else:
            session.pop('oauth_next', None)
        redirect_uri = oauth_redirect_uri('google_authorize_callback')
        return google.authorize_redirect(redirect_uri)
    except requests.RequestException:
        app.logger.exception('Could not start Google authorization')
        return jsonify({'error': 'Could not start Google authorization'}), 502

@app.route('/login/google/callback')
def google_authorize_callback():
    try:
        token = google.authorize_access_token()
        user_info = token.get('userinfo')
    except requests.RequestException:
        app.logger.exception('Google profile request failed')
        return jsonify({'error': 'Could not retrieve the Google profile'}), 502
    except ValueError:
        app.logger.exception('Google returned an invalid profile response')
        return jsonify({'error': 'Google returned an invalid profile response'}), 502

    if not isinstance(user_info, dict):
        return jsonify({'error': 'Google returned an invalid profile response'}), 502

    phone_number = None
    street_address = None
    city = None
    postal_code = None
    try:
        people_response = google.get(
            'https://people.googleapis.com/v1/people/me',
            params={'personFields': 'phoneNumbers,addresses,emailAddresses'},
        )
        people_response.raise_for_status()
        people_data = people_response.json()
        if not isinstance(people_data, dict):
            app.logger.warning('Google People API returned an invalid profile response')
        else:
            phone_numbers = people_data.get('phoneNumbers', [])
            if isinstance(phone_numbers, list):
                first_phone = next(
                    (
                        item.get('value')
                        for item in phone_numbers
                        if isinstance(item, dict)
                        and isinstance(item.get('value'), str)
                        and item.get('value').strip()
                    ),
                    None,
                )
                phone_number = first_phone.strip() if first_phone else None

            addresses = people_data.get('addresses', [])
            if isinstance(addresses, list):
                first_addr = next(
                    (
                        item for item in addresses
                        if isinstance(item, dict)
                        and any(
                            isinstance(item.get(k), str) and item.get(k).strip()
                            for k in ('streetAddress', 'formattedValue', 'city', 'postalCode')
                        )
                    ),
                    None,
                )
                if first_addr:
                    raw_street = (first_addr.get('streetAddress') or first_addr.get('formattedValue') or '').strip()
                    raw_city = (first_addr.get('city') or '').strip()
                    raw_postal = (first_addr.get('postalCode') or '').strip()
                    street_address = raw_street[:250] if raw_street else None
                    city = raw_city[:120] if raw_city else None
                    postal_code = raw_postal[:30] if raw_postal else None
    except requests.HTTPError as error:
        if error.response is not None and error.response.status_code == 403:
            app.logger.warning(
                'Google denied People API profile access (403); enable the People API '
                'and grant the requested user.* read scopes'
            )
        else:
            app.logger.exception('Google People API profile lookup failed')
    except requests.RequestException:
        app.logger.exception('Google People API profile lookup failed')

    google_id = user_info.get('sub')
    if not google_id:
        return jsonify({'error': 'Google profile is missing its account ID'}), 502
    user_name = user_info.get('name')
    user_email = user_info.get('email')
    profile_pic = user_info.get('picture')
    if not isinstance(user_email, str) or not user_email.strip():
        return jsonify({'error': 'Google profile is missing its email address'}), 502
    if user_info.get('email_verified') is not True:
        return jsonify({'error': 'Google must verify the account email address'}), 403
    normalized_email = user_email.strip().lower()

    async def save_google_customer():
        client = Prisma()
        await client.connect()
        try:
            async with client.tx() as transaction:
                google_account = await transaction.googleaccount.find_unique(
                    where={'googleId': google_id},
                )
                if google_account and google_account.customerId is not None:
                    customer = await transaction.customer.find_unique(
                        where={'id': google_account.customerId},
                    )
                    if customer is None:
                        raise RuntimeError('The linked Google customer no longer exists')
                else:
                    customer = await transaction.customer.find_unique(
                        where={'email': normalized_email},
                    )
                    if customer is None:
                        customer_name = (
                            user_name.strip()
                            if isinstance(user_name, str) and user_name.strip()
                            else normalized_email
                        )
                        customer = await transaction.customer.create(data={
                            'email': normalized_email,
                            'name': customer_name,
                            'emailVerified': True,
                            'passwordHash': None,
                            'phone': phone_number,
                            'address': street_address,
                            'city': city,
                            'postalCode': postal_code,
                        })
                    else:
                        existing_google_account = await transaction.googleaccount.find_unique(
                            where={'customerId': customer.id},
                        )
                        if (
                            existing_google_account is not None
                            and existing_google_account.googleId != google_id
                        ):
                            raise ValueError(
                                'This customer account is already linked to another Google account'
                            )
                        update_customer_data = {'emailVerified': True}
                        if not customer.emailVerified:
                            update_customer_data['passwordHash'] = None
                        customer = await transaction.customer.update(
                            where={'id': customer.id},
                            data=update_customer_data,
                        )

                if not customer.isActive or customer.isBlocked:
                    raise PermissionError('This customer account is unavailable')
                missing_profile_updates = {}
                if phone_number is not None and not customer.phone:
                    missing_profile_updates['phone'] = phone_number
                if street_address is not None and not customer.address:
                    missing_profile_updates['address'] = street_address
                if city is not None and not customer.city:
                    missing_profile_updates['city'] = city
                if postal_code is not None and not customer.postalCode:
                    missing_profile_updates['postalCode'] = postal_code
                if missing_profile_updates:
                    customer = await transaction.customer.update(
                        where={'id': customer.id},
                        data=missing_profile_updates,
                    )

                create_google_account = {
                    'googleId': google_id,
                    'customerId': customer.id,
                    'name': user_name,
                    'email': user_email,
                    'profileImage': profile_pic,
                    'phoneNumber': phone_number,
                }
                update_google_account = {
                    'customerId': customer.id,
                    'name': user_name,
                    'email': user_email,
                    'profileImage': profile_pic,
                }
                if phone_number is not None:
                    update_google_account['phoneNumber'] = phone_number
                await transaction.googleaccount.upsert(
                    where={'googleId': google_id},
                    data={
                        'create': create_google_account,
                        'update': update_google_account,
                    },
                )
                return customer
        finally:
            if client.is_connected():
                await client.disconnect()

    try:
        customer = asyncio.run(save_google_customer())
    except PermissionError:
        return jsonify({'error': 'This customer account is unavailable'}), 403
    except ValueError as error:
        return jsonify({'error': str(error)}), 409
    except Exception:
        app.logger.exception('Could not create or link the Google customer account')
        return jsonify({'error': 'Could not complete Google sign-in'}), 503

    next_target = _safe_oauth_next(session.get('oauth_next'))
    session.clear()
    session['identity'] = {
        'id': customer.id,
        'role': 'customer',
        'email': customer.email,
        'name': customer.name,
    }
    session['csrf_token'] = secrets.token_urlsafe(32)
    return redirect(next_target or url_for('homepage'))

if __name__ == '__main__':
    if app_environment == 'production':
        raise RuntimeError(
            'Run the production app with a WSGI server, not Flask app.run()'
        )
    app.run(port=5000, debug=True, use_reloader=False)