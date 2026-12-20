import * as core from '@actions/core';
import * as exec from '@actions/exec';
import * as tc from '@actions/tool-cache';
import { Octokit } from '@octokit/rest';

const baseDownloadURL = "https://github.com/coollabsio/coolify-cli/releases/download";
const fallbackURL = "https://app.coolify.io";
let octokit;

async function getRecentReleases(count = 5) {
    try {
        const response = await octokit.repos.listReleases({
            owner: 'coollabsio',
            repo: 'coolify-cli',
            per_page: count
        });
        return response.data.map(release => release.tag_name.replace(/^v/, ''));
    } catch (error) {
        throw new Error(`Failed to fetch recent releases: ${error.message}`, { cause: error });
    }
}

async function downloadCoolify(version, type, architecture) {
    var platform = 'linux';
    var arch = 'amd64';
    var extension = 'tar.gz';

    switch (type) {
        case 'darwin':
            platform = 'darwin';
            break;
        case 'win32':
            platform = 'windows';
            extension = 'zip'
            break;
        case 'linux':
            platform = 'linux';
            break;
        default:
            core.warning(`unknown platform: ${type}; defaulting to ${platform}`);
            break;
    }

    switch (architecture) {
        case 'arm64':
            arch = 'arm64';
            break;
        case 'x64':
            arch = 'amd64';
            break;
        case 'ia32':
            arch = '386';
            break;
        default:
            core.warning(`unknown architecture: ${architecture}; defaulting to ${arch}`);
            break;
    }

    const downloadURL = `${baseDownloadURL}/v${version}/coolify-cli_${version}_${platform}_${arch}.${extension}`;
    core.debug(`coolify download url: ${downloadURL}`);

    try {
        const coolifyDownload = await tc.downloadTool(downloadURL);
        if (extension === 'zip') {
            return tc.extractZip(coolifyDownload);
        } else {
            return tc.extractTar(coolifyDownload);
        }
    } catch (error) {
        core.warning(`Failed to download coolify v${version}: ${error.message}`);
        throw new Error(`Download failed for version ${version}: ${error.message}`, { cause: error });
    }
}

async function downloadCoolifyWithFallback(type, architecture) {
    const recentReleases = await getRecentReleases(5);

    for (const version of recentReleases) {
        try {
            core.info(`Attempting to download coolify v${version}`);
            const installPath = await downloadCoolify(version, type, architecture);
            core.info(`Successfully downloaded coolify v${version}`);
            return { installPath, version };
        } catch (error) {
            core.warning(`Failed to download coolify v${version}: ${error.message}`);
            continue;
        }
    }

    // If all recent versions fail, throw an error
    throw new Error(`Failed to download coolify. Tried versions: ${recentReleases.join(', ')}`);
}

async function run() {
    try {
        octokit = new Octokit({ auth: core.getInput('github-token'), userAgent: 'setup-coolify' });
        var version = core.getInput('version');

        if ((!version) || (version.toLowerCase() === 'latest')) {
            version = await octokit.repos.getLatestRelease({
                owner: 'coollabsio',
                repo: 'coolify-cli'
            }).then(result => result.data.tag_name);
        }
        if (version && version.charAt(0) === 'v') {
            version = version.substring(1);
        }

        var path = tc.find("coolify", version);
        var actualVersion = version;

        if (!path) {
            try {
                // Try the requested/latest version first
                const installPath = await downloadCoolify(version, process.platform, process.arch);
                path = await tc.cacheDir(installPath, 'coolify', version);
                actualVersion = version;
            } catch (error) {
                // If the download fails (e.g., missing artifacts), try fallback versions
                core.warning(`Failed to download coolify v${version}: ${error.message}`);
                const result = await downloadCoolifyWithFallback(process.platform, process.arch);
                path = await tc.cacheDir(result.installPath, 'coolify', result.version);
                actualVersion = result.version;
            }
        }

        core.addPath(path);
        core.setOutput('coolify-version', actualVersion);
        core.info(`>>> coolify version v${actualVersion} installed to ${path}`);

        var token = core.getInput('token', { required: true });

        var url = core.getInput('url');
        if (!url) {
            url = fallbackURL;
        }
        core.setSecret(token);
        await exec.exec('coolify context add actions-context ' + url + ' ' + token + ' --default --force');
        core.info('>>> Successfully logged into coolify');
    }
    catch (error) {
        core.setFailed(error.message);
    }
}

run();
