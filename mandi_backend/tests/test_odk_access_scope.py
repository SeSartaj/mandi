from django.contrib.auth import get_user_model
from django.test import TestCase
from apps.core.models import Province
from apps.establishments.models import Establishment, EstablishmentType
from apps.integrations.odk_access_scope import establishment_scope_key, permitted_scope_keys


class ScopeKeyTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username="scoped", restrict_province_access=True)
        self.provinces = list(Province.objects.filter(country__code="AF")[:2])
        self.types = list(EstablishmentType.objects.all()[:2])

    def test_scopes_are_exact_province_type_pairs(self):
        self.user.allowed_provinces.add(*self.provinces)
        self.user.restrict_establishment_type_access = True
        self.user.save(update_fields=["restrict_establishment_type_access"])
        self.user.allowed_establishment_types.add(self.types[0])
        keys = permitted_scope_keys(self.user)
        self.assertEqual(set(keys), {f"{p.pk}:{self.types[0].pk}" for p in self.provinces})
        allowed = Establishment(province=self.provinces[0], kind=self.types[0])
        denied = Establishment(province=self.provinces[0], kind=self.types[1])
        self.assertIn(establishment_scope_key(allowed), keys)
        self.assertNotIn(establishment_scope_key(denied), keys)

    def test_empty_provinces_and_unrestricted_user(self):
        self.assertEqual(permitted_scope_keys(self.user), [])
        self.user.restrict_province_access = False
        self.assertIsNone(permitted_scope_keys(self.user))

    def test_empty_types_allow_all_types_in_selected_provinces(self):
        self.user.allowed_provinces.add(self.provinces[0])
        self.assertEqual(set(permitted_scope_keys(self.user)), {f"{self.provinces[0].pk}:{k}" for k in EstablishmentType.objects.values_list("pk", flat=True)})
        self.assertNotIn(establishment_scope_key(Establishment(kind=self.types[0])), permitted_scope_keys(self.user))

    def test_type_only_scope_includes_all_provinces_and_unassigned(self):
        self.user.restrict_province_access = False
        self.user.restrict_establishment_type_access = True
        self.assertEqual(permitted_scope_keys(self.user), [])
        self.user.allowed_establishment_types.add(self.types[0])
        keys = permitted_scope_keys(self.user)
        expected = {f"{p}:{self.types[0].pk}" for p in Province.objects.values_list("pk", flat=True)}
        expected.add(f"unassigned:{self.types[0].pk}")
        self.assertEqual(set(keys), expected)
        self.assertIn(establishment_scope_key(Establishment(kind=self.types[0])), keys)
        self.assertNotIn(establishment_scope_key(Establishment(kind=self.types[1])), keys)


from unittest.mock import patch
from apps.integrations import odk_access_scope as access
from apps.integrations.providers import CollectionError


class CentralScopeTests(ScopeKeyTests):
    def setUp(self):
        super().setUp()
        self.rules = access._rules(1)
        self.props = {access.GLOBAL_ACTOR_PROPERTY, access.SLOT_PREFIX + '1'}
        self.users = {}
        self.filter = {'type': 'property', 'rules': self.rules}

    def request(self, method, path, **kwargs):
        from unittest.mock import Mock
        if method == 'GET' and path.endswith('/actor-properties'):
            return Mock(json=lambda: [{'name': p} for p in self.props])
        if method == 'GET' and path.endswith('/datasets/establishments'):
            return Mock(json=lambda: {'accessFilter': self.filter})
        if method == 'POST' and path.endswith('/actor-properties'):
            self.props.add(kwargs['json']['name']); return Mock()
        if method == 'PATCH' and path.endswith('/datasets/establishments'):
            self.filter = kwargs['json']['accessFilter']; return Mock()
        if method == 'PATCH' and ('/app-users/' in path or '/public-links/' in path):
            values = self.users.setdefault(path, {})
            for k, v in kwargs['json']['properties'].items():
                if v is None: values.pop(k, None)
                else: values[k] = v
            return Mock(json=lambda: {'properties': values.copy()})
        raise AssertionError((method, path))

    def test_multiple_provinces_expand_policy_and_do_not_grant_other_types(self):
        self.user.allowed_provinces.add(*self.provinces)
        self.user.restrict_establishment_type_access = True
        self.user.save(update_fields=["restrict_establishment_type_access"])
        self.user.allowed_establishment_types.add(self.types[0])
        with patch.object(access, '_request', side_effect=self.request):
            access.assign_collector_scope(1, 'establishments', 10, self.user)
        values = self.users['projects/1/app-users/10']
        self.assertEqual(set(values.values()), {f'{p.pk}:{self.types[0].pk}' for p in self.provinces})
        self.assertNotIn(access.GLOBAL_ACTOR_PROPERTY, values)
        self.assertEqual(len(self.filter['rules']), 3)

    def test_restricted_empty_scope_grants_nothing(self):
        with patch.object(access, '_request', side_effect=self.request):
            access.assign_collector_scope(1, 'establishments', 11, self.user)
        self.assertEqual(self.users['projects/1/app-users/11'], {})

    def test_unrestricted_uses_global_only_and_removes_old_values(self):
        self.user.restrict_province_access = False
        self.users['projects/1/app-users/12'] = {access.SLOT_PREFIX + '1': 'old'}
        with patch.object(access, '_request', side_effect=self.request):
            access.assign_collector_scope(1, 'establishments', 12, self.user)
        self.assertEqual(self.users['projects/1/app-users/12'], {access.GLOBAL_ACTOR_PROPERTY: access.GLOBAL_SCOPE_VALUE})

    def test_public_link_and_app_user_scope_can_be_changed_in_place(self):
        app_user = 'projects/1/app-users/12'
        public_link = 'projects/1/forms/test/public-links/20'
        for path in (app_user, public_link):
            self.users[path] = {access.GLOBAL_ACTOR_PROPERTY: 'all'}
        keys = [f'{p.pk}:{self.types[0].pk}' for p in self.provinces]
        with patch.object(access, '_request', side_effect=self.request):
            for path in (app_user, public_link):
                access.set_actor_scope(1, 'establishments', path, keys)
                self.assertEqual(set(self.users[path].values()), set(keys))
                access.set_actor_scope(1, 'establishments', path, keys[:1])
                self.assertEqual(set(self.users[path].values()), set(keys[:1]))
                access.set_actor_scope(1, 'establishments', path, [])
                self.assertEqual(self.users[path], {})

    def test_missing_or_unexpected_policy_fails_closed(self):
        self.filter = None
        with patch.object(access, '_request', side_effect=self.request), self.assertRaises(CollectionError):
            access.assign_collector_scope(1, 'establishments', 10, self.user)
        self.assertEqual(self.users, {})

    @patch('apps.integrations.entities.ensure_dataset')
    def test_setup_ensure_leaves_existing_policy_unchanged(self, ensure_dataset):
        with patch.object(access, '_request', side_effect=self.request):
            configured = access.configure_project_access(
                1, 'establishments', ensure_existing=True
            )
        self.assertFalse(configured)
        ensure_dataset.assert_called_once_with(1, 'establishments')

    def test_reserved_property_collision_prevents_expansion(self):
        self.user.allowed_provinces.add(*self.provinces)
        self.user.restrict_establishment_type_access = True
        self.user.save(update_fields=["restrict_establishment_type_access"])
        self.user.allowed_establishment_types.add(self.types[0])
        self.props.add(access.SLOT_PREFIX + '2')
        with patch.object(access, '_request', side_effect=self.request), self.assertRaises(CollectionError):
            access.assign_collector_scope(1, 'establishments', 10, self.user)
        self.assertEqual(len(self.filter['rules']), 2)

    @patch('apps.integrations.entities.sync_entities')
    @patch('apps.integrations.entities.ensure_dataset')
    def test_setup_refuses_unmanaged_active_app_user(self, ensure, sync):
        from unittest.mock import Mock
        def central(method, path, **kwargs):
            if path.endswith('/datasets/establishments'):
                return Mock(json=lambda: {'accessFilter': None, 'ownerOnly': False})
            if path.endswith('/app-users'):
                return Mock(json=lambda: [{'id': 123, 'token': 'secret'}])
            raise AssertionError((method, path))
        with patch.object(access, '_request', side_effect=central), self.assertRaises(CollectionError):
            access.configure_project_access(1, 'establishments')
        sync.assert_not_called()

    @patch('apps.integrations.entities.download_entities', return_value={})
    @patch('apps.integrations.entities.sync_entities', return_value={'failed': 1, 'central_only': 0})
    @patch('apps.integrations.entities.ensure_dataset')
    def test_setup_does_not_enable_filter_after_failed_reconciliation(self, ensure, sync, download):
        from unittest.mock import Mock
        calls = []
        def central(method, path, **kwargs):
            calls.append((method, path))
            if path.endswith('/datasets/establishments'):
                return Mock(json=lambda: {'accessFilter': None, 'ownerOnly': False})
            if path.endswith('/app-users') or path.endswith('/forms') or path.endswith('/assignments/formfill'):
                return Mock(json=lambda: [])
            raise AssertionError((method, path))
        with patch.object(access, '_request', side_effect=central), self.assertRaises(CollectionError):
            access.configure_project_access(1, 'establishments')
        self.assertFalse(any(method == 'PATCH' for method, path in calls))

    @patch('apps.integrations.entities.download_entities', return_value={})
    @patch('apps.integrations.entities.sync_entities', return_value={'failed': 0, 'central_only': 0})
    @patch('apps.integrations.entities.ensure_dataset')
    def test_setup_preserves_managed_app_users_and_links(self, ensure, sync, download):
        from unittest.mock import Mock
        from apps.inspections.models import Checklist
        from apps.integrations.models import CollectorCredential, CollectorGrant, FormDeployment, WebFormLink
        self.user.allowed_provinces.add(self.provinces[0])
        self.user.restrict_establishment_type_access = True
        self.user.save(update_fields=["restrict_establishment_type_access"])
        self.user.allowed_establishment_types.add(self.types[0])
        CollectorCredential.objects.create(user=self.user, project_id="1", remote_id="12")
        deployment = FormDeployment.objects.create(checklist=Checklist.objects.create(code="scope", name="Scope"), project_id="1", form_id="test", status="deployed")
        CollectorGrant.objects.create(user=self.user, deployment=deployment, remote_id="12")
        WebFormLink.objects.create(user=self.user, deployment=deployment, remote_id="20", token="token", display_name="Collector")
        self.filter = None
        self.props = set()
        def central(method, path, **kwargs):
            if method == 'GET' and path.endswith('/app-users'):
                return Mock(json=lambda: [{'id': 12, 'token': 'secret'}])
            if method == 'GET' and path.endswith('/assignments/formfill'):
                return Mock(json=lambda: [])
            if method == 'GET' and path.endswith('/forms'):
                return Mock(json=lambda: [{'xmlFormId': 'test'}])
            if method == 'GET' and path.endswith('/public-links'):
                return Mock(json=lambda: [{'id': 20, 'token': 'web-token'}])
            return self.request(method, path, **kwargs)
        with patch.object(access, '_request', side_effect=central):
            self.assertTrue(access.configure_project_access(1, 'establishments'))
        expected = {f'{self.provinces[0].pk}:{self.types[0].pk}'}
        self.assertEqual(set(self.users['projects/1/app-users/12'].values()), expected)
        self.assertEqual(set(self.users['projects/1/forms/test/public-links/20'].values()), expected)

    def test_public_link_scope_unrestricted_returns_global_property(self):
        self.user.restrict_province_access = False
        with patch.object(access, '_request', side_effect=self.request):
            props = access.public_link_scope_properties(1, 'establishments', self.user)
        self.assertEqual(props, {access.GLOBAL_ACTOR_PROPERTY: access.GLOBAL_SCOPE_VALUE})

    def test_public_link_scope_restricted_uses_slots_and_expands(self):
        self.user.allowed_provinces.add(*self.provinces)
        self.user.restrict_establishment_type_access = True
        self.user.save(update_fields=["restrict_establishment_type_access"])
        self.user.allowed_establishment_types.add(self.types[0])
        with patch.object(access, '_request', side_effect=self.request):
            props = access.public_link_scope_properties(1, 'establishments', self.user)
        self.assertEqual(
            set(props.values()),
            {f"{p.pk}:{self.types[0].pk}" for p in self.provinces},
        )
        self.assertNotIn(access.GLOBAL_ACTOR_PROPERTY, props)
        self.assertEqual(
            set(props), {access.SLOT_PREFIX + '1', access.SLOT_PREFIX + '2'}
        )
        self.assertEqual(len(self.filter['rules']), 3)

    def test_public_link_scope_restricted_empty_grants_nothing(self):
        with patch.object(access, '_request', side_effect=self.request):
            props = access.public_link_scope_properties(1, 'establishments', self.user)
        self.assertEqual(props, {})

    def test_public_link_scope_missing_policy_fails_closed_for_restricted(self):
        self.filter = None
        with patch.object(access, '_request', side_effect=self.request), self.assertRaises(CollectionError):
            access.public_link_scope_properties(1, 'establishments', self.user)
        self.user.restrict_province_access = False
        with patch.object(access, '_request', side_effect=self.request):
            props = access.public_link_scope_properties(1, 'establishments', self.user)
        self.assertEqual(props, {})

    def test_public_link_scope_without_entity_list_is_empty(self):
        with patch.object(access, '_request', side_effect=self.request):
            props = access.public_link_scope_properties(1, '', self.user)
        self.assertEqual(props, {})
