<?php

/**
 * Single sign-on from the mail panel into Roundcube.
 *
 * The panel redirects to ?_task=login&_action=plugin.mailpanel_sso&token=... with a token
 * signed with a shared secret (HMAC-SHA256, 60 s, single use). The plugin then logs in as
 * that mailbox through a Dovecot master user ("user*master"), while Roundcube keeps the real
 * address as its user, so contacts, identities and settings are the mailbox's own.
 *
 * Config (config.inc.php):
 *   $config['mailpanel_sso_secret']          shared secret, same as WEBMAIL_SSO_SECRET in the panel
 *   $config['mailpanel_sso_master_user']     Dovecot master user name
 *   $config['mailpanel_sso_master_password'] Dovecot master user password
 */
class mailpanel_sso extends rcube_plugin
{
    private const SEPARATOR = '*';

    private const SESSION_KEY = 'mailpanel_sso_master';

    /** @var string|null mailbox from a verified token, during this request only */
    private $target;

    public function init()
    {
        $this->add_hook('startup', [$this, 'startup']);
        $this->add_hook('authenticate', [$this, 'authenticate']);
        $this->add_hook('storage_connect', [$this, 'storage_connect']);
        $this->add_hook('managesieve_connect', [$this, 'managesieve_connect']);
        $this->add_hook('smtp_connect', [$this, 'smtp_connect']);
    }

    public function startup($args)
    {
        if ($args['task'] === 'login' && $args['action'] === 'plugin.mailpanel_sso') {
            $token = rcube_utils::get_input_string('token', rcube_utils::INPUT_GET);
            $this->target = $this->verify($token);

            if ($this->target === null) {
                header('HTTP/1.1 403 Forbidden');
                exit('Link de acesso inválido ou expirado. Volta ao painel e tenta de novo.');
            }

            // Drop any existing webmail session so we never mix two accounts.
            $rcmail = rcmail::get_instance();
            if (! empty($_SESSION['user_id'])) {
                $rcmail->kill_session();
            }

            $args['action'] = 'login';
        }

        return $args;
    }

    public function authenticate($args)
    {
        $rcmail = rcmail::get_instance();

        if ($this->target !== null) {
            $args['user'] = $this->target;
            $args['pass'] = (string) $rcmail->config->get('mailpanel_sso_master_password');
            $args['cookiecheck'] = false;
            $args['valid'] = true;
            $_SESSION[self::SESSION_KEY] = true;
            rcube::write_log('userlogins', sprintf('mailpanel SSO login as %s from %s', $this->target, rcube_utils::remote_addr()));
        } else {
            unset($_SESSION[self::SESSION_KEY]);
        }

        return $args;
    }

    public function storage_connect($args)
    {
        if ($this->isMasterSession()) {
            $args['user'] = $this->masterLogin($args['user']);
        }

        return $args;
    }

    public function managesieve_connect($args)
    {
        if ($this->isMasterSession()) {
            $args['user'] = $this->masterLogin($args['user']);
        }

        return $args;
    }

    public function smtp_connect($args)
    {
        if ($this->isMasterSession()) {
            $rcmail = rcmail::get_instance();
            $args['smtp_user'] = $this->masterLogin($rcmail->get_user_name());
            $args['smtp_pass'] = (string) $rcmail->config->get('mailpanel_sso_master_password');
        }

        return $args;
    }

    private function isMasterSession()
    {
        return $this->target !== null || ! empty($_SESSION[self::SESSION_KEY]);
    }

    private function masterLogin($user)
    {
        $master = (string) rcmail::get_instance()->config->get('mailpanel_sso_master_user');

        if ($master === '' || strpos((string) $user, self::SEPARATOR) !== false) {
            return $user;
        }

        return $user.self::SEPARATOR.$master;
    }

    /**
     * @return string|null the mailbox address when the token is valid
     */
    private function verify($token)
    {
        $rcmail = rcmail::get_instance();
        $secret = (string) $rcmail->config->get('mailpanel_sso_secret');

        if ($secret === '' || ! is_string($token) || substr_count($token, '.') !== 1) {
            return null;
        }

        [$payload, $signature] = explode('.', $token);
        $expected = rtrim(strtr(base64_encode(hash_hmac('sha256', $payload, $secret, true)), '+/', '-_'), '=');
        if (! hash_equals($expected, $signature)) {
            return null;
        }

        $data = json_decode(base64_decode(strtr($payload, '-_', '+/')), true);
        if (! is_array($data) || empty($data['u']) || empty($data['n']) || empty($data['exp']) || (int) $data['exp'] < time()) {
            return null;
        }

        if (! filter_var($data['u'], FILTER_VALIDATE_EMAIL) || ! $this->consumeNonce((string) $data['n'])) {
            return null;
        }

        return strtolower($data['u']);
    }

    /** Each token works once: remember used nonces for a few minutes. */
    private function consumeNonce($nonce)
    {
        $dir = rtrim((string) rcmail::get_instance()->config->get('temp_dir', sys_get_temp_dir()), '/').'/mailpanel_sso';
        if (! is_dir($dir) && ! @mkdir($dir, 0700, true) && ! is_dir($dir)) {
            return false;
        }

        foreach (glob($dir.'/*') ?: [] as $file) {
            if (filemtime($file) < time() - 600) {
                @unlink($file);
            }
        }

        $handle = @fopen($dir.'/'.hash('sha256', $nonce), 'x');
        if ($handle === false) {
            return false;
        }
        fclose($handle);

        return true;
    }
}
